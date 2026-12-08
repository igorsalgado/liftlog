// Glue between the session (B-16) and the sync engine (B-15): sync runs only while a user
// is signed in, and a 401 from `/sync` sends the user back to the login screen.
import { watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useSyncStore } from '@/stores/sync'

export function useSessionSync(): void {
  const auth = useAuthStore()
  const sync = useSyncStore()
  const router = useRouter()

  watch(
    () => auth.isAuthenticated,
    (signedIn) => {
      if (signedIn) sync.start()
      else sync.stop()
    },
    { immediate: true },
  )

  watch(
    () => sync.sessionExpired,
    async (expired) => {
      if (!expired) return
      sync.clearSessionExpired()
      sync.stop()
      // Keep local data: the outbox is sent again after the next login.
      auth.user = null
      await router.replace('/login')
    },
  )
}
