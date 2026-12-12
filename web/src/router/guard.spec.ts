// @vitest-environment node
import 'fake-indexeddb/auto'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { legacyDb } from '@/db/dexie'
import { AUTH_USER_META_KEY, useAuthStore } from '@/stores/auth'
import { afterLogin, installAuthGuard } from './index'

const USER = { id: 'u1', email: 'a@b.c', name: 'A', picture_url: null }

function mockMe(status: number, body: unknown = {}, delayMs = 0) {
  const fetchMock = vi.fn(async () => {
    await new Promise((r) => setTimeout(r, delayMs))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Stub screens: the real ones are lazy and slow to transform under test.
function makeRouter() {
  const stub = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: stub },
      { path: '/login', name: 'login', component: stub, meta: { public: true } },
      { path: '/integracoes', name: 'integracoes', component: stub },
    ],
  })
  installAuthGuard(router)
  return router
}

describe('auth guard (optimistic start)', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await legacyDb.profiles.clear()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('renders at once from the remembered profile without waiting for /me', async () => {
    await legacyDb.profiles.put({ key: AUTH_USER_META_KEY, value: USER })
    const fetchMock = mockMe(200, USER, 3000)
    const router = makeRouter()
    await router.push('/')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('sends the user to /login when the background /me answers 401', async () => {
    await legacyDb.profiles.put({ key: AUTH_USER_META_KEY, value: USER })
    mockMe(401, { detail: 'x', code: 'not_authenticated' })
    const router = makeRouter()
    await router.push('/')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'), { timeout: 5000 })
    expect(useAuthStore().isAuthenticated).toBe(false)
  })

  it('still waits for /me when nothing is remembered', async () => {
    const fetchMock = mockMe(401, { detail: 'x', code: 'not_authenticated' })
    const router = makeRouter()
    await router.push('/')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('preserves a connector consent request through login', async () => {
    mockMe(401, { detail: 'x', code: 'not_authenticated' })
    const router = makeRouter()
    await router.push({ name: 'integracoes', query: { pedido: 'signed-request' } })
    expect(router.currentRoute.value.path).toBe('/login')
    expect(router.currentRoute.value.query.pedido).toBe('signed-request')
    expect(afterLogin(router.currentRoute.value.query.pedido)).toEqual({
      name: 'integracoes', query: { pedido: 'signed-request' },
    })
  })

  it('keeps the local account available when /me has a temporary server failure', async () => {
    await legacyDb.profiles.put({ key: AUTH_USER_META_KEY, value: USER })
    mockMe(503)
    const router = makeRouter()
    await router.push('/')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(useAuthStore().user).toEqual(USER)
    expect(router.currentRoute.value.path).toBe('/')
  })
})
