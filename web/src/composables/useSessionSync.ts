// Glue between the session (B-16) and the sync engine (B-15): sync runs only while a user
// is signed in, and a 401 from `/sync` sends the user back to the login screen.
import { onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useSyncStore } from '@/stores/sync'

export function useSessionSync(): void {
  const auth = useAuthStore()
  const sync = useSyncStore()
  const router = useRouter()

  watch(
    () => auth.user?.id,
    (owner) => {
      sync.stop()
      if (owner) sync.start(owner)
    },
    { immediate: true, flush: 'sync' },
  )

  watch(
    () => sync.sessionExpired,
    async (expired) => {
      if (!expired) return
      sync.clearSessionExpired()
      sync.stop()
      // Keep the owner-specific cache and outbox for their next login.
      await auth.expireSession()
      await router.replace('/login')
    },
  )
  onBeforeUnmount(() => sync.stop())
}
