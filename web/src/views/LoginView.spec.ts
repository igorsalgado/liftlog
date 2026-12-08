import 'fake-indexeddb/auto'
// Acceptance (B-16): login flow with /auth/dev-login and the 403 message, fetch mocked.
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '@/App.vue'
import { db } from '@/db/dexie'
import { createAppRouter } from '@/router'

const USER = { id: 'u1', email: 'dev@example.com', name: 'dev', picture_url: null }

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function mountApp(devLogin: () => Response, startAt = '/login?dev') {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/me') return json(401, { detail: 'Não autenticado.', code: 'not_authenticated' })
    if (url === '/api/v1/auth/dev-login' && init?.method === 'POST') return devLogin()
    throw new Error(`unexpected ${init?.method} ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  const persist = vi.fn(async () => true)
  vi.stubGlobal('navigator', { ...navigator, storage: { persist } })

  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory(), { auth: true })
  await router.push(startAt)
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return { wrapper, router, fetchMock, persist }
}

async function submitEmail(wrapper: Awaited<ReturnType<typeof mountApp>>['wrapper']) {
  await wrapper.find('input[name="email"]').setValue('dev@example.com')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
}

describe('login (B-16)', () => {
  beforeEach(async () => {
    vi.unstubAllGlobals()
    // A previous login remembers the profile (optimistic start); start each case signed out.
    await Promise.all(db.tables.map((table) => table.clear()))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sends a visitor without session to /login and logs in with dev-login', async () => {
    const { wrapper, router, fetchMock, persist } = await mountApp(() => json(200, { user: USER }))

    expect(router.currentRoute.value.path).toBe('/login')
    expect(wrapper.find('.van-tabbar').exists()).toBe(false)

    await submitEmail(wrapper)

    const [, init] = fetchMock.mock.calls.find(([url]) => url === '/api/v1/auth/dev-login')!
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'dev@example.com' })
    expect((init?.headers as Record<string, string>)['X-Requested-With']).toBe('treino')
    await vi.waitFor(() => expect(persist).toHaveBeenCalled())
    // The workout screen is lazy-loaded: wait for the navigation to settle.
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'), { timeout: 5000 })
    await flushPromises()
    expect(wrapper.find('.van-tabbar').exists()).toBe(true)

    await router.push('/login')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('shows the pt-BR message on 403 email_not_allowed and stays on /login', async () => {
    const { wrapper, router } = await mountApp(() =>
      json(403, { detail: 'E-mail não permitido.', code: 'email_not_allowed' }),
    )

    await submitEmail(wrapper)

    expect(router.currentRoute.value.path).toBe('/login')
    expect(wrapper.find('[role="alert"]').text()).toBe('Sua conta ainda não tem acesso.')
  })
})
