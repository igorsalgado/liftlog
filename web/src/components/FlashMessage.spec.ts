import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, flash } from '@/composables/useFlash'
import FlashMessage from './FlashMessage.vue'

describe('FlashMessage', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    dismissFlash()
    vi.useRealTimers()
  })

  it('renders nothing until a message is shown', () => {
    const wrapper = mount(FlashMessage)
    expect(wrapper.find('.flash').exists()).toBe(false)
  })

  it('uses role=status for success and info, role=alert for error', async () => {
    const wrapper = mount(FlashMessage)
    flash.success('Feito.')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.flash').attributes('role')).toBe('status')
    flash.info('Aviso.')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.flash').attributes('role')).toBe('status')
    flash.error('Falhou.')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.flash').attributes('role')).toBe('alert')
    expect(wrapper.text()).toContain('Fechar')
  })

  it('replaces the current message with the new one', async () => {
    const wrapper = mount(FlashMessage)
    flash.success('Primeira.')
    flash.success('Segunda.')
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.flash')).toHaveLength(1)
    expect(wrapper.text()).toContain('Segunda.')
  })

  it('auto-dismisses: 2.5 s plain, 5 s with action, 6 s error', async () => {
    const wrapper = mount(FlashMessage)
    flash.success('Simples.')
    await vi.advanceTimersByTimeAsync(2500)
    expect(wrapper.find('.flash').exists()).toBe(false)

    flash.success('Com ação.', { action: { label: 'Desfazer', run: () => undefined } })
    await vi.advanceTimersByTimeAsync(4999)
    expect(wrapper.find('.flash').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.find('.flash').exists()).toBe(false)

    flash.error('Erro.')
    await vi.advanceTimersByTimeAsync(5999)
    expect(wrapper.find('.flash').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.find('.flash').exists()).toBe(false)
  })

  it('runs the action once and closes the message', async () => {
    const run = vi.fn()
    const wrapper = mount(FlashMessage)
    flash.success('Série 2 registrada.', { action: { label: 'Desfazer', run } })
    await wrapper.vm.$nextTick()
    await wrapper.get('.flash__button--action').trigger('click')
    expect(run).toHaveBeenCalledTimes(1)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.flash').exists()).toBe(false)
  })

  it('closes an error with the Fechar button', async () => {
    const wrapper = mount(FlashMessage)
    flash.error('Falhou.')
    await wrapper.vm.$nextTick()
    await wrapper.get('button[aria-label="Fechar mensagem"]').trigger('click')
    expect(wrapper.find('.flash').exists()).toBe(false)
  })
})
