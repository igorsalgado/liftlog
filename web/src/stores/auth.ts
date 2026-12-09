// Session state: the cookie is HttpOnly, so `GET /me` is the only way to know who is logged in.
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiError, requestJson } from '@/api/client'
import { ACTIVE_PROFILE, cachedProfile, forgetProfile, openAccountDatabase } from '@/db/accountDb'
import { bindAccountDatabase, db, legacyDb } from '@/db/dexie'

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
  const database = db
  await database.transaction('rw', database.tables, async () => {
    await Promise.all(database.tables.map((table) => table.clear()))
  })
}

/** Profile cached in Dexie so the app can open before `/me` answers (optimistic start). */
export const AUTH_USER_META_KEY = ACTIVE_PROFILE

async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    // Best effort: Safari may refuse; the sync outbox still protects pending sets.
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  /** `true` after hydrating a cached profile or checking the cookie with `/me`. */
  const checked = ref(false)
  const isAuthenticated = computed(() => user.value !== null)
  let generation = 0

  async function establishSession(profile: AuthUser, attempt: number, remember: boolean) {
    const database = await openAccountDatabase(profile.id)
    if (attempt !== generation) return false
    if (remember) {
      await legacyDb.profiles.put({ key: AUTH_USER_META_KEY, value: { ...profile } })
      if (attempt !== generation) return false
    }
    checked.value = true
    if (!bindAccountDatabase(profile.id, database)) {
      // A new page is the account boundary for pending view callbacks and subscriptions.
      user.value = null
      if (typeof location !== 'undefined') location.reload()
      return false
    }
    user.value = profile
    return true
  }

  async function expireSession(): Promise<void> {
    generation++
    const owner = user.value?.id
    user.value = null
    checked.value = true
    if (owner) await forgetProfile(owner)
  }

  async function loadMe(): Promise<AuthUser | null> {
    const attempt = generation
    try {
      const profile = await requestJson<AuthUser>('/me')
      await establishSession(profile, attempt, true)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (attempt === generation && error.status === 401) await expireSession()
      // A transient network or service error leaves the cached session available offline.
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
      const attempt = generation
      const cached = await cachedProfile<AuthUser>()
      if (!cached || typeof cached.id !== 'string') return false
      return await establishSession(cached, attempt, false)
    } catch {
      return false
    }
  }

  async function login(credentials: LoginCredentials): Promise<AuthUser> {
    const attempt = ++generation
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
    await establishSession(response.user, attempt, true)
    await requestPersistentStorage()
    return response.user
  }

  async function logout(): Promise<void> {
    // Only wipe local data once the server dropped the cookie: offline, nothing is lost.
    try {
      await requestJson<void>('/auth/logout', { method: 'POST', expectedUser: user.value?.id })
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error
      await expireSession()
      return
    }
    await expireSession()
    await clearLocalData()
  }

  async function deleteAccount(): Promise<void> {
    await requestJson<void>('/me', { method: 'DELETE', expectedUser: user.value?.id })
    await expireSession()
    await clearLocalData()
  }

  return { user, checked, isAuthenticated, hydrate, loadMe, login, logout, deleteAccount, expireSession }
})
