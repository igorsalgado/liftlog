// Sync engine (docs/SYNC.md): push the outbox in batches, apply the pull, advance the cursor.
// Framework-free: the Pinia store (`@/stores/sync`) only mirrors its state.
import type { Transaction } from 'dexie'
import { ApiError, postSync } from '@/api/client'
import type { LocalChanges, Rejected } from '@/api/mappers'
import { db, type TreinoDB } from '@/db/dexie'
import type { EntityName, OutboxEntry } from '@/db/types'
import { flushWorkoutCompletions } from '@/db/workoutPlans'
import { normalize } from '@/domain/normalize'

export const BATCH_SIZE = 500
export const BACKOFF_MS = [5_000, 15_000, 60_000] as const
export const INTERVAL_MS = 60_000
export const DEBOUNCE_MS = 1_000
export const CURSOR_KEY = 'syncCursor'
const SYNC_COMPLETE_KEY = 'syncComplete'

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncState {
  status: SyncStatus
  pendingCount: number
  /** UTC ISO timestamp of the last successful sync. */
  lastSyncAt: string | null
  initialPullPending: boolean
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
  database?: TreinoDB
  ownerId?: string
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
async function loadRows(database: TreinoDB, entries: OutboxEntry[]): Promise<LocalChanges> {
  const changes: LocalChanges = { exercises: [], workouts: [], sets: [] }
  for (const entity of TABLES) {
    const ids = [...new Set(entries.filter((e) => e.entity === entity).map((e) => e.entityId))]
    if (ids.length === 0) continue
    const rows = await database.table(entity).bulkGet(ids)
    ;(changes[entity] as unknown[]) = rows.filter((r) => r !== undefined)
  }
  return changes
}

type ComparableRow = { id: string; updatedAt: string } & Record<string, unknown>

/** Server wins ties with differing values. Identical echoes need no IndexedDB write. */
async function applyChanges(database: TreinoDB, changes: LocalChanges): Promise<void> {
  for (const entity of TABLES) {
    const incoming = changes[entity] as unknown as ComparableRow[]
    if (incoming.length === 0) continue
    const table = database.table<ComparableRow, string>(entity)
    const local = await table.bulkGet(incoming.map((r) => r.id))
    const winners = incoming.filter((row, i) => {
      const current = local[i]
      return !current || row.updatedAt > current.updatedAt || (
        row.updatedAt === current.updatedAt && Object.entries(row).some(([field, value]) => current[field] !== value)
      )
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
  private readonly database: TreinoDB
  private readonly ownerId?: string

  private readonly listeners = new Set<(event: SyncEvent) => void>()
  private state: SyncState = { status: 'idle', pendingCount: 0, lastSyncAt: null, initialPullPending: false }
  private running: Promise<SyncOutcome> | null = null
  private controller: AbortController | null = null
  private applyTransaction: Transaction | null = null
  private rerun = false
  private failures = 0
  private started = false
  private needsInitialPull = true

  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryNotBefore = 0
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: SyncEngineOptions = {}) {
    this.env = options.env ?? (typeof window === 'undefined' ? null : browserEnv())
    this.batchSize = options.batchSize ?? BATCH_SIZE
    this.backoffMs = options.backoffMs ?? BACKOFF_MS
    this.intervalMs = options.intervalMs ?? INTERVAL_MS
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS
    this.database = options.database ?? db
    this.ownerId = options.ownerId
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
  async refreshPending(signal?: AbortSignal): Promise<number> {
    const entries = await this.database.outbox.toArray()
    const count = new Set(entries.map((e) => key(e.entity, e.entityId))).size
    if (!signal?.aborted && count !== this.state.pendingCount) this.setState({ pendingCount: count })
    return count
  }

  /**
   * Push + pull until the outbox is empty and the server has nothing more.
   * Concurrent pulls share the running pass. A new write can schedule a follow-up.
   */
  sync(): Promise<SyncOutcome> {
    if (Date.now() < this.retryNotBefore) return Promise.resolve('skipped')
    if (this.running) return this.running
    const controller = new AbortController()
    this.controller = controller
    this.running = this.run(controller.signal).finally(() => {
      this.running = null
      this.controller = null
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

  private async run(signal: AbortSignal): Promise<SyncOutcome> {
    if (!this.isOnline()) {
      this.setState({ status: 'offline', initialPullPending: false })
      await this.refreshPending(signal)
      return 'offline'
    }
    this.setState({ status: 'syncing', initialPullPending: this.needsInitialPull })
    const database = this.database
    try {
      const [savedCursor, completed] = await database.meta.bulkGet([CURSOR_KEY, SYNC_COMPLETE_KEY])
      if (signal.aborted) return 'skipped'
      this.needsInitialPull = !savedCursor || completed?.value === false
      this.setState({ initialPullPending: this.needsInitialPull })
      for (;;) {
        const entries = await database.outbox.orderBy('seq').limit(this.batchSize).toArray()
        const changes = await loadRows(database, entries)
        const cursor = ((await database.meta.get(CURSOR_KEY))?.value as string | undefined) ?? null
        if (signal.aborted) return 'skipped'
        const response = await postSync({ cursor, changes }, normalize, signal, this.ownerId)
        if (signal.aborted) return 'skipped'

        await database.transaction(
          'rw',
          [database.exercises, database.workouts, database.sets, database.outbox, database.meta],
          async (transaction) => {
            if (signal.aborted) return
            this.applyTransaction = transaction
            await applyChanges(database, response.changes)
            // Only the seqs sent: rows edited again during the request keep a newer entry.
            if (entries.length) await database.outbox.bulkDelete(entries.map((e) => e.seq as number))
            // Another tab may have advanced this opaquely ordered cursor since the request started.
            const current = (await database.meta.get(CURSOR_KEY))?.value ?? null
            if (current === cursor) {
              await database.meta.put({ key: CURSOR_KEY, value: response.cursor })
              if (this.state.initialPullPending) {
                await database.meta.put({ key: SYNC_COMPLETE_KEY, value: !response.hasMore })
              }
            }
          },
        ).finally(() => { this.applyTransaction = null })
        if (signal.aborted) return 'skipped'

        if (response.rejected.length > 0) {
          console.warn('[sync] linhas rejeitadas pelo servidor', response.rejected)
          this.emit({ type: 'rejected', rejected: response.rejected })
        }

        const remaining = await database.outbox.count()
        if (signal.aborted) return 'skipped'
        if (remaining === 0 && !response.hasMore) break
      }
      if (this.ownerId) await flushWorkoutCompletions(database, this.ownerId, signal)
      if (signal.aborted) return 'skipped'
      this.failures = 0
      this.clearRetry()
      this.needsInitialPull = false
      this.setState({ status: 'idle', lastSyncAt: new Date().toISOString(), initialPullPending: false })
      return 'ok'
    } catch (error) {
      return signal.aborted ? 'skipped' : this.fail(error)
    } finally {
      if (!signal.aborted) await this.refreshPending(signal)
    }
  }

  private fail(error: unknown): SyncOutcome {
    if (error instanceof ApiError && error.status === 401) {
      this.clearRetry()
      this.setState({ status: 'error', initialPullPending: false })
      this.emit({ type: 'session-expired' })
      return 'unauthorized'
    }
    const network = error instanceof ApiError ? error.isNetwork : true
    if (!(error instanceof ApiError)) console.error('[sync] falha inesperada', error)
    this.failures += 1
    this.scheduleRetry(error instanceof ApiError && error.status === 429 ? error.retryAfterMs : undefined)
    this.setState({ status: network ? 'offline' : 'error', initialPullPending: false })
    return network ? 'offline' : 'error'
  }

  private scheduleRetry(retryAfterMs?: number): void {
    this.clearRetry()
    const backoff = this.backoffMs[Math.min(this.failures, this.backoffMs.length) - 1]
    const delay = Math.max(backoff, retryAfterMs ?? 0)
    if (retryAfterMs !== undefined) this.retryNotBefore = Date.now() + retryAfterMs
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.trigger('retry')
    }, delay)
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.retryNotBefore = 0
  }

  /**
   * Entry point of every trigger. `online`, `visible` and `manual` go now; `write` and
   * `interval` wait while a backoff retry is pending.
   */
  async trigger(reason: Trigger): Promise<SyncOutcome> {
    if (reason === 'interval' && this.env?.document?.visibilityState === 'hidden') return 'skipped'
    if (Date.now() < this.retryNotBefore) return 'skipped'
    if ((reason === 'write' || reason === 'interval') && this.retryTimer) return 'skipped'
    if (reason === 'write' && !this.isOnline()) {
      await this.refreshPending()
      if (this.state.status !== 'offline') this.setState({ status: 'offline' })
      return 'offline'
    }
    if (reason === 'write' && this.running) this.rerun = true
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
    if (!this.started) return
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
    this.database.outbox.hook('creating', this.onOutboxWrite)
    this.intervalTimer = setInterval(() => void this.trigger('interval'), this.intervalMs)
    void this.trigger('manual')
  }

  /** Detaches the triggers and clears every pending timer. */
  stop(): void {
    this.rerun = false
    this.controller?.abort()
    if (this.applyTransaction?.active) this.applyTransaction.abort()
    if (this.started) {
      this.started = false
      this.env?.window.removeEventListener('online', this.onOnline)
      this.env?.window.removeEventListener('offline', this.onOffline)
      this.env?.document?.removeEventListener('visibilitychange', this.onVisibility)
      this.database.outbox.hook('creating').unsubscribe(this.onOutboxWrite)
    }
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.intervalTimer = null
    this.debounceTimer = null
    this.clearRetry()
  }
}
