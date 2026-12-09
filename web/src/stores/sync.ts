// Pinia mirror of the sync engine state (B-15). Views read it; the engine does the work.
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Rejected } from '@/api/mappers'
import { SyncEngine, type SyncStatus } from '@/sync/engine'

export const useSyncStore = defineStore('sync', () => {
  const pendingCount = ref(0)
  const status = ref<SyncStatus>('idle')
  const lastSyncAt = ref<string | null>(null)
  const initialPullPending = ref(false)
  /** Rows the server refused (validation_error, invalid_id, foreign_owner) since start. */
  const rejectedCount = ref(0)
  const lastRejected = ref<Rejected[]>([])
  /** Set on `401`; the auth layer (B-16) watches it, sends the user to /login and calls `clearSessionExpired()`. */
  const sessionExpired = ref(false)

  let engine: SyncEngine | null = null
  let unsubscribe: (() => void) | null = null

  /** Binds the store to an engine and attaches the triggers. Idempotent. */
  function start(ownerId: string): void {
    if (engine) return
    engine = new SyncEngine({ ownerId })
    unsubscribe = engine.on((event) => {
      if (event.type === 'state') {
        pendingCount.value = event.state.pendingCount
        status.value = event.state.status
        lastSyncAt.value = event.state.lastSyncAt
        initialPullPending.value = event.state.initialPullPending
      } else if (event.type === 'rejected') {
        rejectedCount.value += event.rejected.length
        lastRejected.value = event.rejected
      } else {
        sessionExpired.value = true
      }
    })
    engine.start()
  }

  function stop(): void {
    unsubscribe?.()
    unsubscribe = null
    engine?.stop()
    engine = null
    pendingCount.value = 0
    status.value = 'idle'
    lastSyncAt.value = null
    initialPullPending.value = false
    rejectedCount.value = 0
    lastRejected.value = []
  }

  function syncNow() {
    return engine?.trigger('manual') ?? Promise.resolve('skipped' as const)
  }

  function clearSessionExpired(): void {
    sessionExpired.value = false
  }

  return {
    pendingCount,
    status,
    lastSyncAt,
    initialPullPending,
    rejectedCount,
    lastRejected,
    sessionExpired,
    start,
    stop,
    syncNow,
    clearSessionExpired,
  }
})
