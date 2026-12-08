// Pinia mirror of the sync engine state (B-15). Views read it; the engine does the work.
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Rejected } from '@/api/mappers'
import { type SyncEngine, type SyncStatus, syncEngine } from '@/sync/engine'

export const useSyncStore = defineStore('sync', () => {
  const pendingCount = ref(0)
  const status = ref<SyncStatus>('idle')
  const lastSyncAt = ref<string | null>(null)
  /** Rows the server refused (validation_error, invalid_id, foreign_owner) since start. */
  const rejectedCount = ref(0)
  const lastRejected = ref<Rejected[]>([])
  /** Set on `401`; the auth layer (B-16) watches it, sends the user to /login and calls `clearSessionExpired()`. */
  const sessionExpired = ref(false)

  let engine: SyncEngine | null = null
  let unsubscribe: (() => void) | null = null

  /** Binds the store to an engine and attaches the triggers. Idempotent. */
  function start(target: SyncEngine = syncEngine): void {
    if (engine) return
    engine = target
    const state = engine.getState()
    pendingCount.value = state.pendingCount
    status.value = state.status
    lastSyncAt.value = state.lastSyncAt
    unsubscribe = engine.on((event) => {
      if (event.type === 'state') {
        pendingCount.value = event.state.pendingCount
        status.value = event.state.status
        lastSyncAt.value = event.state.lastSyncAt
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
  }

  function syncNow() {
    return (engine ?? syncEngine).sync()
  }

  function clearSessionExpired(): void {
    sessionExpired.value = false
  }

  return {
    pendingCount,
    status,
    lastSyncAt,
    rejectedCount,
    lastRejected,
    sessionExpired,
    start,
    stop,
    syncNow,
    clearSessionExpired,
  }
})
