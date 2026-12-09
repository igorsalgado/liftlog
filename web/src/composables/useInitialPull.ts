import { computed, getCurrentInstance } from 'vue'
import { useSyncStore } from '@/stores/sync'

export function useInitialPull() {
  const pinia = getCurrentInstance()?.appContext.config.globalProperties.$pinia
  const sync = pinia && useSyncStore(pinia)
  return computed(() => Boolean(sync?.initialPullPending))
}
