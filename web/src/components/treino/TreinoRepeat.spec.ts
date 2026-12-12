import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { listPlan, planExercise } from '@/db/plan'
import { saveExercise, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import { addDays } from '@/domain/dates'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()
const YESTERDAY = addDays(TODAY, -1)
const THREE_DAYS_AGO = addDays(TODAY, -3)
const label = `${THREE_DAYS_AGO.slice(8, 10)}/${THREE_DAYS_AGO.slice(5, 7)}`

async function seedWorkout(date = THREE_DAYS_AGO) {
  await setMeta(USER_ID_META_KEY, USER)
  const rows = [
    ['Supino reto', 'peito'],
    ['Rosca direta', 'biceps'],
  ] as const
  for (const [order, [name, category]] of rows.entries()) {
    await saveExercise({
      exercise: { id: exerciseId(USER, name), name, nameNorm: name.toLowerCase(), category },
      workout: { id: workoutId(USER, date), date },
      exerciseOrder: order,
      sets: [{ id: newSetId(), setNumber: 1, reps: 10, weightKg: 20 }],
    })
  }
}

const current = () => useFlash().current.value

async function mountEmpty() {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('input[role="combobox"]').exists()).toBe(true))
  await flushPromises()
  return wrapper
}

describe('Repeat a workout on the Treino screen', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
  afterEach(() => dismissFlash())

  it('hides the button when there is no previous workout', async () => {
    await setMeta(USER_ID_META_KEY, USER)
    const wrapper = await mountEmpty()
    expect(wrapper.find('.repeat').exists()).toBe(false)
    wrapper.unmount()
  })

  it('empty day: shows what will be copied, and one tap fills the plan with a flash and Desfazer', async () => {
    await seedWorkout(YESTERDAY)
    await seedWorkout()
    const wrapper = await mountEmpty()
    await vi.waitFor(() => expect(wrapper.find('.repeat__title').exists()).toBe(true))
    expect(wrapper.get('.repeat__title').text()).toBe(`Repetir treino de ${label}`)
    expect(wrapper.get('.repeat__subtitle').text()).toBe('Treino de peito e bíceps · 2 exercícios')
    const outbox = await db.outbox.count()

    await wrapper.get('.repeat__main').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('ul[aria-label="Exercícios de hoje"]').exists()).toBe(true))
    await flushPromises()

    expect((await listPlan(TODAY)).map((p) => p.name)).toEqual(['Supino reto', 'Rosca direta'])
    expect(wrapper.findAll('.item__name').map((n) => n.text())).toEqual(['Supino reto', 'Rosca direta'])
    await vi.waitFor(() => expect(wrapper.find('input[role="combobox"]').exists()).toBe(false))
    await vi.waitFor(() => expect(wrapper.findAll('.item__toggle')[0].attributes('aria-expanded')).toBe('true'))
    await vi.waitFor(() => expect(current()?.message).toBe('2 exercícios adicionados ao plano.'))
    expect(current()?.action?.label).toBe('Desfazer')
    expect(await db.outbox.count()).toBe(outbox)

    await useFlash().runAction()
    await flushPromises()
    expect(await db.plan.count()).toBe(0)
    await vi.waitFor(() => expect(wrapper.find('input[role="combobox"]').exists()).toBe(true))
    wrapper.unmount()
  })

  it('with a day already planned, the planner offers the suggested date and skips duplicates', async () => {
    await seedWorkout()
    await planExercise({ userId: USER, date: TODAY, name: 'Supino reto', category: 'peito' })
    const wrapper = mount(TreinoView, { attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find('li[data-kind]').exists()).toBe(true))
    await flushPromises()
    expect(wrapper.find('.repeat').exists()).toBe(false) // footer only has "+ Exercício" and "Planejar mais"

    await wrapper.findAll('button').find((b) => b.text() === 'Planejar mais')!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.repeat__main').exists()).toBe(true))
    expect(wrapper.get('.repeat__main').text()).toBe(`Trazer do treino de ${label}`)
    await wrapper.get('.repeat__main').trigger('click')
    await vi.waitFor(() => expect(current()?.message).toBe('1 exercício adicionado. 1 já estava no treino.'))
    expect((await listPlan(TODAY)).map((p) => p.name)).toEqual(['Supino reto', 'Rosca direta'])
    wrapper.unmount()
  })

  it('when everything is already in the day, an info flash and nothing is added', async () => {
    await seedWorkout()
    await planExercise({ userId: USER, date: TODAY, name: 'Supino reto', category: 'peito' })
    await planExercise({ userId: USER, date: TODAY, name: 'Rosca direta', category: 'biceps' })
    const wrapper = mount(TreinoView, { attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find('li[data-kind]').exists()).toBe(true))
    await wrapper.findAll('button').find((b) => b.text() === 'Planejar mais')!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.repeat__main').exists()).toBe(true))
    await wrapper.get('.repeat__main').trigger('click')
    await vi.waitFor(() =>
      expect(current()?.message).toBe('Todos os exercícios desse treino já estão no treino de hoje.'),
    )
    expect(current()?.kind).toBe('info')
    expect(await db.plan.count()).toBe(2)
    wrapper.unmount()
  })

  it('keeps manual selection available if there is no workout three days ago', async () => {
    await seedWorkout(YESTERDAY)
    const wrapper = await mountEmpty()
    await vi.waitFor(() => expect(wrapper.find('.repeat__others').exists()).toBe(true))
    expect(wrapper.find('.repeat__main').exists()).toBe(false)
    await wrapper.get('.repeat__others').trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('.repeat__option')).toHaveLength(1))
    await wrapper.get('.repeat__option').trigger('click')
    await vi.waitFor(async () => expect(await db.plan.count()).toBe(2))
    wrapper.unmount()
  })
})
