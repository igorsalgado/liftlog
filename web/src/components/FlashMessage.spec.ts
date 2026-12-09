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

  describe('record variant ("Novo RP!")', () => {
    const show = () =>
      flash.record('Novo RP! · Peito +2,1% no período (90 dias)', {
        detail: 'Supino reto 66 kg (antes 60 kg)',
        action: { label: 'Desfazer', run: () => undefined },
      })

    it('shows the trophy icon, both lines and the record class, as a polite status', async () => {
      const wrapper = mount(FlashMessage)
      show()
      await wrapper.vm.$nextTick()
      const el = wrapper.get('.flash')
      expect(el.classes()).toContain('flash--record')
      expect(el.attributes('role')).toBe('status')
      expect(el.find('.flash__icon svg').exists()).toBe(true)
      expect(el.get('.flash__text').text()).toContain('Novo RP! · Peito +2,1% no período (90 dias)')
      expect(el.get('.flash__detail').text()).toBe('Supino reto 66 kg (antes 60 kg)')
      expect(el.get('.flash__text').text().startsWith('Novo RP!')).toBe(true)
    })

    it('keeps Desfazer, runs it once and lasts 5 s', async () => {
      const run = vi.fn()
      const wrapper = mount(FlashMessage)
      flash.record('Novo RP! · Peito', { action: { label: 'Desfazer', run } })
      await vi.advanceTimersByTimeAsync(4999)
      expect(wrapper.find('.flash').exists()).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.find('.flash').exists()).toBe(false)

      flash.record('Novo RP! · Peito', { action: { label: 'Desfazer', run } })
      await wrapper.vm.$nextTick()
      await wrapper.get('.flash__button--action').trigger('click')
      expect(run).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.flash').exists()).toBe(false)
    })

    it('works without a percentage or a second line', async () => {
      const wrapper = mount(FlashMessage)
      flash.record('Novo RP! · Peito')
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('Novo RP! · Peito')
      expect(wrapper.find('.flash__detail').exists()).toBe(false)
    })

    it('other kinds have no trophy and no detail line', async () => {
      const wrapper = mount(FlashMessage)
      flash.success('Série 2 registrada.')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.flash__icon').exists()).toBe(false)
      expect(wrapper.find('.flash__detail').exists()).toBe(false)
    })

    it('replaces a previous message (one at a time)', async () => {
      const wrapper = mount(FlashMessage)
      flash.success('Série 1 registrada.')
      show()
      await wrapper.vm.$nextTick()
      expect(wrapper.findAll('.flash')).toHaveLength(1)
      expect(wrapper.get('.flash').classes()).toContain('flash--record')
    })
  })

  it('closes an error with the Fechar button', async () => {
    const wrapper = mount(FlashMessage)
    flash.error('Falhou.')
    await wrapper.vm.$nextTick()
    await wrapper.get('button[aria-label="Fechar mensagem"]').trigger('click')
    expect(wrapper.find('.flash').exists()).toBe(false)
  })
})
