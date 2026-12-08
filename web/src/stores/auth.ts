// Session state: the cookie is HttpOnly, so `GET /me` is the only way to know who is logged in.
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiError, requestJson } from '@/api/client'
import { db } from '@/db/dexie'
import { getMeta, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'

export interface AuthUser {
  id: string
  email: string
  name: string | null
  picture_url: string | null
}

export type LoginCredentials = { credential: string } | { devEmail: string }

/** pt-BR message for a failed login (UI_SPEC §1). */
export function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403 && error.code === 'email_not_allowed') {
      return 'Sua conta ainda não tem acesso.'
    }
    if (error.isNetwork) return 'Sem conexão. Verifique a internet e tente de novo.'
    if (error.status === 401) return 'Não foi possível validar o login do Google. Tente de novo.'
  }
  return 'Não foi possível entrar. Tente de novo.'
}

async function clearLocalData(): Promise<void> {
  // Local data belongs to the user who logged out: wipe every table, keep the schema.
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()))
  })
}

/** Client-side ids (UUIDv5) are derived from the user id, so screens read it from Dexie. */
async function rememberUser(user: AuthUser): Promise<void> {
  await setMeta(USER_ID_META_KEY, user.id)
  // Plain copy: `user` may be a reactive proxy, which IndexedDB cannot clone.
  await setMeta(AUTH_USER_META_KEY, { ...user })
}

/** Profile cached in Dexie so the app can open before `/me` answers (optimistic start). */
export const AUTH_USER_META_KEY = 'authUser'

async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    // Best effort: Safari may refuse; the sync outbox still protects pending sets.
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  /** `true` once `/me` answered at least once (with a user or 401). */
  const checked = ref(false)
  const isAuthenticated = computed(() => user.value !== null)

  async function loadMe(): Promise<AuthUser | null> {
    try {
      user.value = await requestJson<AuthUser>('/me')
      await rememberUser(user.value)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.status === 401) await setMeta(AUTH_USER_META_KEY, null)
      if (error.isNetwork) {
        // Offline: keep whatever we knew so the app still opens (data lives in Dexie).
        checked.value = true
        return user.value
      }
      user.value = null
    }
    checked.value = true
    return user.value
  }

  /**
   * Optimistic start: when a previous session left its profile in Dexie, trust it for the first
   * render and let the caller confirm with `loadMe()` in the background. Returns whether it did.
   */
  async function hydrate(): Promise<boolean> {
    try {
      const cached = await getMeta<AuthUser | null>(AUTH_USER_META_KEY)
      if (!cached || typeof cached.id !== 'string') return false
      user.value = cached
      checked.value = true
      return true
    } catch {
      return false
    }
  }

  async function login(credentials: LoginCredentials): Promise<AuthUser> {
    const response =
      'credential' in credentials
        ? await requestJson<{ user: AuthUser }>('/auth/google', {
            method: 'POST',
            body: { credential: credentials.credential },
          })
        : await requestJson<{ user: AuthUser }>('/auth/dev-login', {
            method: 'POST',
            body: { email: credentials.devEmail },
          })
    user.value = response.user
    checked.value = true
    await rememberUser(response.user)
    await requestPersistentStorage()
    return response.user
  }

  async function logout(): Promise<void> {
    // Only wipe local data once the server dropped the cookie: offline, nothing is lost.
    await requestJson<void>('/auth/logout', { method: 'POST' })
    user.value = null
    await clearLocalData()
  }

  async function deleteAccount(): Promise<void> {
    await requestJson<void>('/me', { method: 'DELETE' })
    user.value = null
    await clearLocalData()
  }

  return { user, checked, isAuthenticated, hydrate, loadMe, login, logout, deleteAccount }
})
