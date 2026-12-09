import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PeriodChips from './PeriodChips.vue'

describe('PeriodChips (generalized by `options`)', () => {
  it('keeps the Histórico default: 7 days, 30 days and Tudo', () => {
    const wrapper = mount(PeriodChips, { props: { modelValue: '7' } })
    expect(wrapper.findAll('.chip').map((c) => c.text())).toEqual(['7 dias', '30 dias', 'Tudo'])
    expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe('Período')
  })

  it('marks only the selected chip with aria-checked and the active class', () => {
    const wrapper = mount(PeriodChips, { props: { modelValue: '30' } })
    expect(wrapper.findAll('.chip').map((c) => c.attributes('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(wrapper.findAll('.chip--active')).toHaveLength(1)
    expect(wrapper.findAll('[role="radio"]')).toHaveLength(3)
  })

  it('emits the value of the tapped chip (v-model)', async () => {
    const wrapper = mount(PeriodChips, { props: { modelValue: '7' } })
    await wrapper.findAll('.chip')[2].trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['all']])
  })

  it('renders custom options (Desempenho: 30, 90, Tudo)', async () => {
    const wrapper = mount(PeriodChips, {
      props: {
        modelValue: '90',
        options: [
          { value: '30', label: '30 dias' },
          { value: '90', label: '90 dias' },
          { value: 'all', label: 'Tudo' },
        ],
      },
    })
    expect(wrapper.findAll('.chip').map((c) => c.text())).toEqual(['30 dias', '90 dias', 'Tudo'])
    expect(wrapper.findAll('.chip').map((c) => c.attributes('aria-checked'))).toEqual(['false', 'true', 'false'])
    await wrapper.findAll('.chip')[0].trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['30']])
  })
})
