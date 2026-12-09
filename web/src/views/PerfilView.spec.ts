import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from '@/router'
import { AUTH_USER_META_KEY, useAuthStore } from '@/stores/auth'
import { legacyDb } from '@/db/dexie'
import PerfilView from './PerfilView.vue'

describe('PerfilView', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows the user and logs out', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore()
    const user = { id: 'u1', email: 'ana@example.com', name: 'Ana Silva', picture_url: null }
    await legacyDb.profiles.put({ key: AUTH_USER_META_KEY, value: user })
    expect(await auth.hydrate()).toBe(true)
    const router = createAppRouter(createMemoryHistory())
    await router.push('/perfil')
    await router.isReady()

    const wrapper = mount(PerfilView, { global: { plugins: [pinia, router] } })
    expect(wrapper.text()).toContain('Ana Silva')
    expect(wrapper.text()).toContain('ana@example.com')
    expect(wrapper.text()).toContain('AS')

    const logout = wrapper.findAll('button').find((b) => b.text() === 'Sair')!
    await logout.trigger('click')
    await flushPromises()

    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/auth/logout'))
    expect(call).toBeTruthy()
    expect(auth.user).toBeNull()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
  })
})
