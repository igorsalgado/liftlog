import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { describe, expect, it } from 'vitest'
import App from '@/App.vue'
import { APP_NAME } from '@/config'
import { createAppRouter } from '@/router'

async function mountApp(path = '/') {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [createPinia(), router] } })
  await flushPromises()
  return { wrapper, router }
}

describe('App navigation', () => {
  it('renders the four tabs in order with pt-BR labels', async () => {
    const { wrapper } = await mountApp()
    const labels = wrapper.findAll('.van-tabbar-item').map((tab) => tab.text())
    expect(labels).toEqual(['Histórico', 'RP', 'Treino', 'Exportar', 'Perfil'])
  })

  it('shows the workout screen on /', async () => {
    const { wrapper } = await mountApp()
    expect(wrapper.find('h1').text()).toBe('Treino de hoje')
  })

  it('navigates to /rp and shows personal records', async () => {
    const { wrapper, router } = await mountApp()
    await router.push('/rp')
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('Recordes pessoais')
    expect(wrapper.text()).toContain('Maior carga de cada exercício')
  })

  it('redirects unknown paths to /', async () => {
    const { router } = await mountApp('/nao-existe')
    expect(router.currentRoute.value.path).toBe('/')
  })
})

describe('config', () => {
  it('defaults APP_NAME to LiftLog', () => {
    expect(APP_NAME).toBe('LiftLog')
  })
})

describe('App boot', () => {
  it('does not render the tab bar while the route guard is pending', async () => {
    const router = createAppRouter(createMemoryHistory())
    const wrapper = mount(App, { global: { plugins: [createPinia(), router] } })
    expect(wrapper.find('.van-tabbar').exists()).toBe(false)
    expect(wrapper.find('.splash').exists()).toBe(true)
    await router.push('/')
    await flushPromises()
    expect(wrapper.find('.van-tabbar').exists()).toBe(true)
  })
})
