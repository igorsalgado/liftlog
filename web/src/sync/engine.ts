// Sync engine (docs/SYNC.md): push the outbox in batches, apply the pull, advance the cursor.
// Framework-free: the Pinia store (`@/stores/sync`) only mirrors its state.
import type { Transaction } from 'dexie'
import { ApiError, postSync } from '@/api/client'
import type { LocalChanges, Rejected } from '@/api/mappers'
import { db } from '@/db/dexie'
import { getMeta, setMeta } from '@/db/repositories'
import type { EntityName, OutboxEntry } from '@/db/types'
import { normalize } from '@/domain/normalize'

export const BATCH_SIZE = 500
export const BACKOFF_MS = [5_000, 15_000, 60_000] as const
export const INTERVAL_MS = 60_000
export const DEBOUNCE_MS = 1_000
export const CURSOR_KEY = 'syncCursor'

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncState {
  status: SyncStatus
  pendingCount: number
  /** UTC ISO timestamp of the last successful sync. */
  lastSyncAt: string | null
}

export type SyncEvent =
  | { type: 'state'; state: SyncState }
  /** `401` from the API: the outbox is kept; the auth layer (B-16) sends the user to /login. */
  | { type: 'session-expired' }
  | { type: 'rejected'; rejected: Rejected[] }

export type SyncOutcome = 'ok' | 'skipped' | 'offline' | 'unauthorized' | 'error'

/** What the engine needs from the browser; injectable for tests. */
export interface SyncEnvironment {
  window: EventTarget
  document?: EventTarget & { visibilityState: string }
  isOnline: () => boolean
}

export interface SyncEngineOptions {
  env?: SyncEnvironment
  batchSize?: number
  backoffMs?: readonly number[]
  intervalMs?: number
  debounceMs?: number
}

type Trigger = 'write' | 'interval' | 'online' | 'visible' | 'retry' | 'manual'

const TABLES = ['exercises', 'workouts', 'sets'] as const satisfies readonly EntityName[]

function browserEnv(): SyncEnvironment {
  return {
    window: globalThis.window,
    document: globalThis.document,
    isOnline: () => globalThis.navigator?.onLine ?? true,
  }
}

const key = (entity: EntityName, id: string) => `${entity}:${id}`

/** Loads the current version of each queued row, deduped by entity + id. */
async function loadRows(entries: OutboxEntry[]): Promise<LocalChanges> {
  const changes: LocalChanges = { exercises: [], workouts: [], sets: [] }
  for (const entity of TABLES) {
    const ids = [...new Set(entries.filter((e) => e.entity === entity).map((e) => e.entityId))]
    if (ids.length === 0) continue
    const rows = await db.table(entity).bulkGet(ids)
    ;(changes[entity] as unknown[]) = rows.filter((r) => r !== undefined)
  }
  return changes
}

/** LWW: a pulled row wins when `updatedAt >=` the local one. Pulled rows never enter the outbox. */
async function applyChanges(changes: LocalChanges): Promise<void> {
  for (const entity of TABLES) {
    const incoming = changes[entity] as Array<{ id: string; updatedAt: string }>
    if (incoming.length === 0) continue
    const table = db.table(entity)
    const local = (await table.bulkGet(incoming.map((r) => r.id))) as Array<
      { updatedAt: string } | undefined
    >
    const winners = incoming.filter((row, i) => {
      const current = local[i]
      return !current || row.updatedAt >= current.updatedAt
    })
    if (winners.length > 0) await table.bulkPut(winners)
  }
}

export class SyncEngine {
  private readonly env: SyncEnvironment | null
  private readonly batchSize: number
  private readonly backoffMs: readonly number[]
  private readonly intervalMs: number
  private readonly debounceMs: number

  private readonly listeners = new Set<(event: SyncEvent) => void>()
  private state: SyncState = { status: 'idle', pendingCount: 0, lastSyncAt: null }
  private running: Promise<SyncOutcome> | null = null
  private rerun = false
  private failures = 0
  private started = false

  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: SyncEngineOptions = {}) {
    this.env = options.env ?? (typeof window === 'undefined' ? null : browserEnv())
    this.batchSize = options.batchSize ?? BATCH_SIZE
    this.backoffMs = options.backoffMs ?? BACKOFF_MS
    this.intervalMs = options.intervalMs ?? INTERVAL_MS
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS
  }

  getState(): SyncState {
    return { ...this.state }
  }

  on(listener: (event: SyncEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: SyncEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private setState(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch }
    this.emit({ type: 'state', state: this.getState() })
  }

  private isOnline(): boolean {
    return this.env?.isOnline() ?? true
  }

  /** Distinct rows waiting in the outbox. */
  async refreshPending(): Promise<number> {
    const entries = await db.outbox.toArray()
    const count = new Set(entries.map((e) => key(e.entity, e.entityId))).size
    if (count !== this.state.pendingCount) this.setState({ pendingCount: count })
    return count
  }

  /**
   * Push + pull until the outbox is empty and the server has nothing more.
   * Concurrent calls share the running pass (and schedule one more round after it).
   */
  sync(): Promise<SyncOutcome> {
    if (this.running) {
      this.rerun = true
      return this.running
    }
    this.running = this.run().finally(() => {
      this.running = null
      if (this.rerun) {
        this.rerun = false
        void this.trigger('manual')
      }
    })
    return this.running
  }

  /** Resolves when no sync pass is running. */
  async idle(): Promise<void> {
    while (this.running) await this.running
  }

  private async run(): Promise<SyncOutcome> {
    if (!this.isOnline()) {
      this.setState({ status: 'offline' })
      await this.refreshPending()
      return 'offline'
    }
    this.setState({ status: 'syncing' })
    try {
      for (;;) {
        const entries = await db.outbox.orderBy('seq').limit(this.batchSize).toArray()
        const changes = await loadRows(entries)
        const cursor = (await getMeta<string>(CURSOR_KEY)) ?? null
        const response = await postSync({ cursor, changes }, normalize)

        await db.transaction(
          'rw',
          [db.exercises, db.workouts, db.sets, db.outbox, db.meta],
          async () => {
            await applyChanges(response.changes)
            // Only the seqs sent: rows edited again during the request keep a newer entry.
            await db.outbox.bulkDelete(entries.map((e) => e.seq as number))
            await setMeta(CURSOR_KEY, response.cursor)
          },
        )

        if (response.rejected.length > 0) {
          console.warn('[sync] linhas rejeitadas pelo servidor', response.rejected)
          this.emit({ type: 'rejected', rejected: response.rejected })
        }

        const remaining = await db.outbox.count()
        if (remaining === 0 && !response.hasMore) break
      }
      this.failures = 0
      this.clearRetry()
      this.setState({ status: 'idle', lastSyncAt: new Date().toISOString() })
      return 'ok'
    } catch (error) {
      return this.fail(error)
    } finally {
      await this.refreshPending()
    }
  }

  private fail(error: unknown): SyncOutcome {
    if (error instanceof ApiError && error.status === 401) {
      this.clearRetry()
      this.setState({ status: 'error' })
      this.emit({ type: 'session-expired' })
      return 'unauthorized'
    }
    const network = error instanceof ApiError ? error.isNetwork : true
    if (!(error instanceof ApiError)) console.error('[sync] falha inesperada', error)
    this.failures += 1
    this.scheduleRetry()
    this.setState({ status: network ? 'offline' : 'error' })
    return network ? 'offline' : 'error'
  }

  private scheduleRetry(): void {
    this.clearRetry()
    const delay = this.backoffMs[Math.min(this.failures, this.backoffMs.length) - 1]
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.trigger('retry')
    }, delay)
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  /**
   * Entry point of every trigger. `online`, `visible` and `manual` go now; `write` and
   * `interval` wait while a backoff retry is pending.
   */
  async trigger(reason: Trigger): Promise<SyncOutcome> {
    if ((reason === 'write' || reason === 'interval') && this.retryTimer) return 'skipped'
    if (reason === 'write' && !this.isOnline()) {
      await this.refreshPending()
      if (this.state.status !== 'offline') this.setState({ status: 'offline' })
      return 'offline'
    }
    return this.sync()
  }

  private readonly onOnline = () => void this.trigger('online')
  private readonly onOffline = () => this.setState({ status: 'offline' })
  private readonly onVisibility = () => {
    if (this.env?.document?.visibilityState === 'visible') void this.trigger('visible')
  }

  private readonly onOutboxWrite = (_key: unknown, _obj: unknown, transaction: Transaction) => {
    transaction.on('complete', () => this.onLocalWrite())
  }

  /** Debounced: refreshes the counter and syncs once the burst of writes settles. */
  private onLocalWrite(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.trigger('write')
    }, this.debounceMs)
  }

  /** Attaches every trigger and runs a first sync (app opened). Idempotent. */
  start(): void {
    if (this.started) return
    this.started = true
    this.env?.window.addEventListener('online', this.onOnline)
    this.env?.window.addEventListener('offline', this.onOffline)
    this.env?.document?.addEventListener('visibilitychange', this.onVisibility)
    db.outbox.hook('creating', this.onOutboxWrite)
    this.intervalTimer = setInterval(() => void this.trigger('interval'), this.intervalMs)
    void this.trigger('manual')
  }

  /** Detaches the triggers and clears every pending timer. */
  stop(): void {
    if (this.started) {
      this.started = false
      this.env?.window.removeEventListener('online', this.onOnline)
      this.env?.window.removeEventListener('offline', this.onOffline)
      this.env?.document?.removeEventListener('visibilitychange', this.onVisibility)
      db.outbox.hook('creating').unsubscribe(this.onOutboxWrite)
    }
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.intervalTimer = null
    this.debounceTimer = null
    this.clearRetry()
  }
}

/** The app-wide engine (browser environment). */
export const syncEngine = new SyncEngine()
