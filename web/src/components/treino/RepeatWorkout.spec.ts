import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { RepeatSource } from '@/db/repeatWorkout'
import RepeatWorkout from './RepeatWorkout.vue'

const source = (workoutId: string, date: string, title: string, count: number): RepeatSource => ({
  workoutId,
  date,
  title,
  exercises: Array.from({ length: count }, (_, i) => ({
    name: `Exercício ${i}`,
    category: 'peito',
    exerciseOrder: i,
  })),
})

const LAST = source('w5', '2026-12-05', 'Treino de peito, ombro e bíceps', 7)
const OTHER = source('w3', '2026-12-03', 'Treino de costas e quadríceps', 1)

const mountIt = (
  sources: RepeatSource[],
  variant: 'empty' | 'planner' = 'empty',
  busy = false,
) => mount(RepeatWorkout, { props: { sources, variant, busy }, attachTo: document.body })

describe('RepeatWorkout', () => {
  it('renders nothing without a previous workout', () => {
    const wrapper = mountIt([])
    expect(wrapper.find('section').exists()).toBe(false)
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('empty variant: label with the date and subtitle with title and exercise count', () => {
    const wrapper = mountIt([LAST])
    expect(wrapper.get('.repeat__title').text()).toBe('Repetir treino de 05/12')
    expect(wrapper.get('.repeat__subtitle').text()).toBe('Treino de peito, ombro e bíceps · 7 exercícios')
    expect(wrapper.findAll('button')).toHaveLength(1) // no "Outros treinos" with a single source
  })

  it('uses the singular for one exercise', () => {
    const wrapper = mountIt([OTHER])
    expect(wrapper.get('.repeat__subtitle').text()).toBe('Treino de costas e quadríceps · 1 exercício')
  })

  it('tapping the main button picks the last workout', async () => {
    const wrapper = mountIt([LAST, OTHER])
    await wrapper.get('.repeat__main').trigger('click')
    expect(wrapper.emitted('pick')).toEqual([[LAST]])
  })

  it('planner variant: compact button whose aria-label says what will be copied', () => {
    const wrapper = mountIt([LAST], 'planner')
    const button = wrapper.get('.repeat__main')
    expect(button.text()).toBe('Trazer do último treino')
    expect(button.attributes('aria-label')).toBe(
      'Trazer do último treino: Treino de peito, ombro e bíceps · 7 exercícios, de 05/12',
    )
    expect(wrapper.find('.repeat__subtitle').exists()).toBe(false)
  })

  it('busy disables the main button and "Outros treinos" (no double tap)', async () => {
    const wrapper = mountIt([LAST, OTHER], 'empty', true)
    expect(wrapper.get('.repeat__main').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.repeat__others').attributes('disabled')).toBeDefined()
    await wrapper.get('.repeat__main').trigger('click')
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  describe('"Outros treinos" picker', () => {
    it('opens a list with name, date and count, focusing the first item', async () => {
      const wrapper = mountIt([LAST, OTHER])
      await wrapper.get('.repeat__others').trigger('click')
      await wrapper.vm.$nextTick()

      const picker = wrapper.get('[role="group"][aria-label="Outros treinos"]')
      const options = picker.findAll('.repeat__option').map((o) => o.text())
      expect(options).toEqual([
        'Treino de peito, ombro e bíceps05/12 · 7 ex.',
        'Treino de costas e quadríceps03/12 · 1 ex.',
      ])
      expect(document.activeElement).toBe(picker.findAll('.repeat__option')[0].element)
      expect(wrapper.find('.repeat__others').exists()).toBe(false)
    })

    it('choosing an option emits that source and closes the picker', async () => {
      const wrapper = mountIt([LAST, OTHER])
      await wrapper.get('.repeat__others').trigger('click')
      await wrapper.findAll('.repeat__option')[1].trigger('click')
      expect(wrapper.emitted('pick')).toEqual([[OTHER]])
      expect(wrapper.find('.repeat__picker').exists()).toBe(false)
    })

    it('"Fechar" and Esc close it and return focus to "Outros treinos"', async () => {
      const wrapper = mountIt([LAST, OTHER])
      await wrapper.get('.repeat__others').trigger('click')
      await wrapper.get('.repeat__close').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.repeat__picker').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('.repeat__others').element)

      await wrapper.get('.repeat__others').trigger('click')
      await wrapper.get('.repeat__picker').trigger('keydown.esc')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.repeat__picker').exists()).toBe(false)
      expect(wrapper.emitted('pick')).toBeUndefined()
    })
  })
})
