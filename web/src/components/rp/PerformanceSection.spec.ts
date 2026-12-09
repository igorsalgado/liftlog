import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { saveExercise } from '@/db/repositories'
import type { Category } from '@/db/types'
import PerformanceBar from './PerformanceBar.vue'
import PerformanceSection from './PerformanceSection.vue'

const D1 = '2026-11-20'
const D2 = '2026-12-05'
const OLD = '2026-08-01'

let order = 0

/** One exercise with one entry per date: `[date, [reps, kg][]]`. */
async function seed(
  id: string,
  name: string,
  category: Category,
  sessions: [date: string, sets: [reps: number, kg: number][]][],
) {
  const exercise = { id, name, nameNorm: name.toLowerCase(), category }
  order += 1
  for (const [date, sets] of sessions) {
    await saveExercise({
      exercise,
      workout: { id: `wk-${date}`, date },
      exerciseOrder: order,
      sets: sets.map(([reps, weightKg], i) => ({ id: `${id}-${date}-${i}`, setNumber: i + 1, reps, weightKg })),
    })
  }
}

/** The owner example (ADR-17): Quadríceps +4,9% above Peito +2,6%. */
async function seedOwnerExample() {
  await seed('agacha', 'Agachamento', 'quadriceps', [[D1, [[5, 100]]], [D2, [[5, 105]]]])
  await seed('legpress', 'Leg press', 'quadriceps', [[D1, [[10, 200]]], [D2, [[12, 200]]]])
  await seed('supino', 'Supino', 'peito', [[D1, [[10, 60]]], [D2, [[10, 62]]]])
  await seed('crucifixo', 'Crucifixo', 'peito', [[D1, [[12, 14]]], [D2, [[12, 14]]]])
}

async function mountSection(): Promise<VueWrapper> {
  const wrapper = mount(PerformanceSection, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('.perf__skeleton').exists()).toBe(false))
  await flushPromises()
  return wrapper
}

const items = (w: VueWrapper) => w.findAll('.perf__item')
const summaries = (w: VueWrapper) => items(w).map((li) => li.get('.visually-hidden').text())
const chip = (w: VueWrapper, label: string) => w.findAll('.chip').find((c) => c.text() === label)!
const button = (w: VueWrapper, label: string) => w.findAll('button').find((b) => b.text() === label)!

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 8, 12, 0))
  await db.delete()
  await db.open()
})
afterEach(() => vi.useRealTimers())

describe('PerformanceSection (B-44)', () => {
  it('shows the title, subtitle and the 3 chips with 90 days selected', async () => {
    await seedOwnerExample()
    const wrapper = await mountSection()
    expect(wrapper.get('h2').text()).toBe('Desempenho')
    expect(wrapper.text()).toContain('Progressão de força por categoria')
    expect(wrapper.findAll('.chip').map((c) => [c.text(), c.attributes('aria-checked')])).toEqual([
      ['30 dias', 'false'],
      ['90 dias', 'true'],
      ['Tudo', 'false'],
    ])
    wrapper.unmount()
  })

  it('starts with a skeleton of 9 bars while loading', () => {
    const wrapper = mount(PerformanceSection)
    const skeleton = wrapper.get('.perf__skeleton')
    expect(skeleton.attributes('aria-busy')).toBe('true')
    expect(skeleton.findAll('.perf__skeleton-row')).toHaveLength(9)
    wrapper.unmount()
  })

  it('ranks Quadríceps +4,9% above Peito +2,6%, with categories without data last', async () => {
    await seedOwnerExample()
    const wrapper = await mountSection()
    expect(wrapper.get('ol').attributes('aria-label')).toBe('Progressão por categoria')
    expect(summaries(wrapper)).toEqual([
      '1º Quadríceps: +4,9%, 2 exercícios',
      '2º Peito: +2,6%, 2 exercícios',
      '3º Bíceps: sem dados no período',
      '4º Tríceps: sem dados no período',
      '5º Ombro: sem dados no período',
      '6º Costas: sem dados no período',
      '7º Posterior de coxa: sem dados no período',
      '8º Glúteos: sem dados no período',
      '9º Panturrilhas: sem dados no período',
    ])
    const visible = items(wrapper).map((li) => li.get('.perf__value').text())
    expect(visible).toEqual(['+4,9%', '+2,6%', ...Array(7).fill('Sem dados no período')])
    wrapper.unmount()
  })

  it('bars are proportional to the best progress, and decorative (aria-hidden)', async () => {
    await seedOwnerExample()
    const wrapper = await mountSection()
    const widths = wrapper.findAllComponents(PerformanceBar).map((b) => b.props('ratio'))
    expect(widths[0]).toBe(1)
    expect(widths[1]).toBeCloseTo(0.0257 / 0.0488, 1)
    expect(widths.slice(2)).toEqual(Array(7).fill(0))
    expect(wrapper.get('.bar').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.bar__fill').attributes('style')).toContain('width: 100%')
    wrapper.unmount()
  })

  it('a tiny positive progress still gets a visible bar (at least 4%)', async () => {
    await seed('big', 'Leg press', 'quadriceps', [[D1, [[10, 100]]], [D2, [[10, 150]]]])
    await seed('small', 'Rosca', 'biceps', [[D1, [[10, 100]]], [D2, [[10, 101]]]])
    const wrapper = await mountSection()
    const [, second] = wrapper.findAllComponents(PerformanceBar)
    expect(second.props('ratio')).toBeCloseTo(0.04, 5)
    wrapper.unmount()
  })

  it('a negative progress has an empty bar and a down arrow beside the text, above categories without data', async () => {
    await seed('puxada', 'Puxada', 'costas', [[D1, [[10, 60]]], [D2, [[10, 54]]]])
    const wrapper = await mountSection()
    expect(summaries(wrapper)[0]).toBe('1º Costas: −10,5%, 1 exercício')
    expect(items(wrapper)[0].get('.perf__value').text()).toBe('↓ −10,5%')
    expect(wrapper.findAllComponents(PerformanceBar)[0].props('ratio')).toBe(0)
    wrapper.unmount()
  })

  it('switches the period without reloading: 30 days drops the older session', async () => {
    await seed('supino', 'Supino', 'peito', [[OLD, [[10, 50]]], [D1, [[10, 60]]], [D2, [[10, 66]]]])
    const wrapper = await mountSection()
    expect(summaries(wrapper)[0]).toBe('1º Peito: +9,5%, 1 exercício') // 90 days: D1 -> D2

    await chip(wrapper, 'Tudo').trigger('click')
    await vi.waitFor(() => expect(summaries(wrapper)[0]).toBe('1º Peito: +27,8%, 1 exercício'))
    expect(chip(wrapper, 'Tudo').attributes('aria-checked')).toBe('true')

    await chip(wrapper, '30 dias').trigger('click')
    await vi.waitFor(() => expect(summaries(wrapper)[0]).toBe('1º Peito: +9,5%, 1 exercício'))
    wrapper.unmount()
  })

  it('empty period: explains and offers "Ver tudo", which switches to Tudo', async () => {
    await seed('supino', 'Supino', 'peito', [[OLD, [[10, 50]]], ['2026-08-10', [[10, 55]]]])
    const wrapper = await mountSection()
    expect(wrapper.text()).toContain(
      'Sem dados em 90 dias. Treine um exercício em dois dias diferentes para ver a progressão.',
    )
    expect(wrapper.find('ol').exists()).toBe(false)

    await button(wrapper, 'Ver tudo').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('ol').exists()).toBe(true))
    expect(chip(wrapper, 'Tudo').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('.perf__button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('no "Ver tudo" button when Tudo itself is empty-of-comparisons', async () => {
    await seed('supino', 'Supino', 'peito', [[D2, [[10, 60]]]])
    const wrapper = await mountSection()
    await chip(wrapper, 'Tudo').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Sem dados em tudo.'))
    expect(wrapper.find('.perf__button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('without any set: asks to register workouts', async () => {
    const wrapper = await mountSection()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Registre treinos para ver seu desempenho.'))
    expect(wrapper.find('ol').exists()).toBe(false)
    wrapper.unmount()
  })

  it('"Como é calculado" toggles the explanation with aria-expanded', async () => {
    await seedOwnerExample()
    const wrapper = await mountSection()
    const toggle = button(wrapper, 'Como é calculado')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#perf-help').exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('#perf-help').text()).toContain('Exercícios feitos em um só dia ficam de fora.')

    await toggle.trigger('click')
    expect(wrapper.find('#perf-help').exists()).toBe(false)
    wrapper.unmount()
  })

  it('"Ver em tabela" shows an equivalent, accessible table', async () => {
    await seedOwnerExample()
    await seed('novo', 'Crucifixo inclinado', 'peito', [[D2, [[10, 20]]]])
    const wrapper = await mountSection()
    const toggle = button(wrapper, 'Ver em tabela')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')

    expect(button(wrapper, 'Ocultar tabela').attributes('aria-expanded')).toBe('true')
    const table = wrapper.get('table')
    expect(table.get('caption').text()).toBe('Progressão por categoria em 90 dias')
    expect(table.findAll('thead th').map((th) => [th.text(), th.attributes('scope')])).toEqual([
      ['Categoria', 'col'],
      ['Progressão', 'col'],
      ['Exercícios', 'col'],
      ['Maior contribuição', 'col'],
    ])
    const rows = table.findAll('tbody tr').map((tr) => [tr.get('th').attributes('scope'), ...tr.findAll('td').map((td) => td.text())])
    expect(rows[0]).toEqual(['row', '+4,9%', '2 (0 sem comparação)', 'Leg press (+4,0 pontos)'])
    expect(rows[1].slice(0, 3)).toEqual(['row', '+2,6%', '2 (1 sem comparação)'])
    expect(rows[2]).toEqual(['row', 'Sem dados', '0 (0 sem comparação)', '—'])
    wrapper.unmount()
  })

  it('updates by itself when a set is written (liveQuery)', async () => {
    await seed('supino', 'Supino', 'peito', [[D1, [[10, 60]]], [D2, [[10, 66]]]])
    const wrapper = await mountSection()
    expect(summaries(wrapper)[0]).toBe('1º Peito: +9,5%, 1 exercício')

    await seed('supino', 'Supino', 'peito', [['2026-12-07', [[10, 72]]]])
    await vi.waitFor(() => expect(summaries(wrapper)[0]).toBe('1º Peito: +18,2%, 1 exercício'))
    wrapper.unmount()
  })

  it('shows an alert when the calculation fails', async () => {
    await seedOwnerExample()
    const spy = vi.spyOn(db.workouts, 'where').mockImplementation(() => {
      throw new Error('boom')
    })
    const wrapper = mount(PerformanceSection)
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').exists()).toBe(true))
    expect(wrapper.get('[role="alert"]').text()).toBe('Não foi possível calcular o desempenho.')
    expect(wrapper.find('.perf__skeleton').exists()).toBe(false)
    spy.mockRestore()
    wrapper.unmount()
  })
})
