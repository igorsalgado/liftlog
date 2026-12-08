import { storeToRefs } from 'pinia'
import { useSyncStore } from '@/stores/sync'

/**
 * Sync state for components. The first call starts the engine (triggers + first sync);
 * call it once the user is logged in (B-16).
 */
export function useSync() {
  const store = useSyncStore()
  store.start()
  const { pendingCount, status, lastSyncAt, rejectedCount, sessionExpired } = storeToRefs(store)
  return {
    pendingCount,
    status,
    lastSyncAt,
    rejectedCount,
    sessionExpired,
    syncNow: store.syncNow,
    clearSessionExpired: store.clearSessionExpired,
  }
}
