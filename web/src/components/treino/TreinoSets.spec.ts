import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { listPlan, planExercise } from '@/db/plan'
import { listDay, saveExercise, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import { addDays } from '@/domain/dates'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()
const YESTERDAY = addDays(TODAY, -1)

async function seed(planned: string[]) {
  await setMeta(USER_ID_META_KEY, USER)
  await saveExercise({
    exercise: {
      id: exerciseId(USER, 'Supino reto'),
      name: 'Supino reto',
      nameNorm: 'supino reto',
      category: 'peito',
    },
    workout: { id: workoutId(USER, YESTERDAY), date: YESTERDAY },
    exerciseOrder: 0,
    sets: [
      { id: newSetId(), setNumber: 1, reps: 12, weightKg: 20 },
      { id: newSetId(), setNumber: 2, reps: 10, weightKg: 30 },
    ],
  })
  for (const name of planned) {
    await planExercise({ userId: USER, date: TODAY, name, category: 'peito' })
  }
}

async function mountList() {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('li[data-kind]').exists()).toBe(true))
  await flushPromises()
  return wrapper
}

const item = (wrapper: VueWrapper, name: string) =>
  wrapper.findAll('li[data-kind]').find((li) => li.find('.item__name').text() === name)!
const toggleOf = (wrapper: VueWrapper, name: string) => item(wrapper, name).get('.item__toggle')
const inputs = (wrapper: VueWrapper, name: string) =>
  item(wrapper, name).findAll<HTMLInputElement>('input')
const flashMessage = () => useFlash().current.value?.message

async function register(wrapper: VueWrapper, name: string, expectedSets: number) {
  const li = item(wrapper, name)
  await li.get('.next__register').trigger('click')
  await vi.waitFor(async () => {
    const day = await listDay(workoutId(USER, TODAY))
    expect(day?.exercises.find((e) => e.exercise.name === name)?.sets).toHaveLength(expectedSets)
  })
  await vi.waitFor(() => expect(flashMessage()).toBe(`Série ${expectedSets} registrada.`))
  await flushPromises()
}

describe('Treino sets (US-3, US-4)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
  afterEach(() => dismissFlash())

  it('US-3: one item open at a time, aria-expanded follows, tapping again collapses', async () => {
    await seed(['Supino reto', 'Crucifixo'])
    const wrapper = await mountList()
    expect(wrapper.findAll('.item__toggle').map((b) => b.attributes('aria-expanded'))).toEqual([
      'false',
      'false',
    ])

    await toggleOf(wrapper, 'Supino reto').trigger('click')
    expect(toggleOf(wrapper, 'Supino reto').attributes('aria-expanded')).toBe('true')

    await toggleOf(wrapper, 'Crucifixo').trigger('click')
    expect(toggleOf(wrapper, 'Supino reto').attributes('aria-expanded')).toBe('false')
    expect(toggleOf(wrapper, 'Crucifixo').attributes('aria-expanded')).toBe('true')

    await toggleOf(wrapper, 'Crucifixo').trigger('click')
    expect(toggleOf(wrapper, 'Crucifixo').attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it('US-3: a day with exactly one item opens it', async () => {
    await seed(['Supino reto'])
    const wrapper = await mountList()
    expect(toggleOf(wrapper, 'Supino reto').attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('US-4: first set of a planned exercise comes pre-filled from the last workout, 2 taps (M2)', async () => {
    await seed(['Supino reto', 'Crucifixo'])
    const wrapper = await mountList()
    await toggleOf(wrapper, 'Supino reto').trigger('click') // tap 1
    await vi.waitFor(() =>
      expect(inputs(wrapper, 'Supino reto').map((i) => i.element.value)).toEqual(['12', '20']),
    )
    expect(item(wrapper, 'Supino reto').text()).toContain(`Do treino de ${YESTERDAY.slice(8)}/${YESTERDAY.slice(5, 7)}`)

    await register(wrapper, 'Supino reto', 1) // tap 2

    // The item became a "done" one, the plan row is gone and the next set repeats this one.
    expect(item(wrapper, 'Supino reto').attributes('data-kind')).toBe('done')
    expect(item(wrapper, 'Supino reto').text()).toContain('12×20')
    expect(await listPlan(TODAY)).toHaveLength(1)
    await vi.waitFor(() =>
      expect(item(wrapper, 'Supino reto').get('.next__register').text()).toBe('Registrar série 2'),
    )
    expect(inputs(wrapper, 'Supino reto').map((i) => i.element.value)).toEqual(['12', '20'])
    expect(item(wrapper, 'Supino reto').text()).toContain('Da série anterior')
    expect(wrapper.get('h1').text()).toBe('Treino de peito')
    wrapper.unmount()
  })

  it('US-4: Desfazer on the first set puts the item back as planned, same position', async () => {
    await seed(['Supino reto', 'Crucifixo'])
    const wrapper = await mountList()
    await toggleOf(wrapper, 'Supino reto').trigger('click')
    await vi.waitFor(() =>
      expect(inputs(wrapper, 'Supino reto')[0].element.value).toBe('12'),
    )
    await register(wrapper, 'Supino reto', 1)

    await useFlash().runAction()
    await vi.waitFor(() => expect(item(wrapper, 'Supino reto').attributes('data-kind')).toBe('planned'))
    expect(wrapper.findAll('.item__name').map((n) => n.text())).toEqual(['Supino reto', 'Crucifixo'])
    expect(await listPlan(TODAY)).toHaveLength(2)
    expect((await listDay(workoutId(USER, TODAY)))?.exercises ?? []).toHaveLength(0)
    wrapper.unmount()
  })

  it('US-4: invalid reps or kg flash an error and write nothing', async () => {
    await seed(['Crucifixo'])
    const wrapper = await mountList()
    const [reps, kg] = inputs(wrapper, 'Crucifixo')

    await reps.setValue('0')
    await kg.setValue('20')
    await item(wrapper, 'Crucifixo').get('.next__register').trigger('click')
    expect(flashMessage()).toBe('Informe as repetições (1 a 999).')

    await reps.setValue('10')
    await kg.setValue('20,555')
    await item(wrapper, 'Crucifixo').get('.next__register').trigger('click')
    expect(flashMessage()).toBe('Informe a carga em kg (0 a 999,99).')

    expect(await db.sets.count()).toBe(2) // only the seeded history
    wrapper.unmount()
  })

  it('US-4: keeps typed values after collapsing and reopening; accepts a comma and 0 kg', async () => {
    await seed(['Crucifixo', 'Rosca direta'])
    const wrapper = await mountList()
    await toggleOf(wrapper, 'Crucifixo').trigger('click')
    await inputs(wrapper, 'Crucifixo')[0].setValue('8')
    await inputs(wrapper, 'Crucifixo')[1].setValue('0')
    await toggleOf(wrapper, 'Rosca direta').trigger('click')
    await toggleOf(wrapper, 'Crucifixo').trigger('click')
    expect(inputs(wrapper, 'Crucifixo').map((i) => i.element.value)).toEqual(['8', '0'])

    await inputs(wrapper, 'Crucifixo')[1].setValue('2,5')
    await register(wrapper, 'Crucifixo', 1)
    const day = await listDay(workoutId(USER, TODAY))
    expect(day?.exercises[0].sets[0]).toMatchObject({ reps: 8, weightKg: 2.5 })
    wrapper.unmount()
  })

  it('US-4: stops at 10 sets with a message instead of the next row', async () => {
    await seed(['Crucifixo'])
    const wrapper = await mountList()
    const [reps, kg] = inputs(wrapper, 'Crucifixo')
    await reps.setValue('10')
    await kg.setValue('15')
    for (let n = 1; n <= 10; n += 1) await register(wrapper, 'Crucifixo', n)

    await vi.waitFor(() =>
      expect(item(wrapper, 'Crucifixo').text()).toContain('Máximo de 10 séries neste exercício.'),
    )
    expect(item(wrapper, 'Crucifixo').find('.next__register').exists()).toBe(false)
    wrapper.unmount()
  })

  it('US-4: the pencil of a done item opens the edit card and keeps items inactive', async () => {
    await seed(['Crucifixo'])
    const wrapper = await mountList()
    await inputs(wrapper, 'Crucifixo')[0].setValue('10')
    await inputs(wrapper, 'Crucifixo')[1].setValue('15')
    await register(wrapper, 'Crucifixo', 1)

    await item(wrapper, 'Crucifixo').get('button[aria-label="Editar Crucifixo"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('section[aria-label="Exercício atual"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
