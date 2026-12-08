import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { listPlan } from '@/db/plan'
import { saveExercise, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import { addDays } from '@/domain/dates'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()
const YESTERDAY = addDays(TODAY, -1)

async function seedHistory() {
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
    sets: [{ id: newSetId(), setNumber: 1, reps: 12, weightKg: 20 }],
  })
}

const flashMessage = () => useFlash().current.value?.message

async function mountScreen(waitFor: 'card' | 'list' = 'card') {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  await vi.waitFor(() =>
    expect(
      wrapper.find(waitFor === 'card' ? 'input[role="combobox"]' : 'ul[aria-label="Exercícios de hoje"]').exists(),
    ).toBe(true),
  )
  await flushPromises()
  return wrapper
}

async function tapText(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find((b) => b.text().includes(text))
  if (!button) throw new Error(`no button "${text}"`)
  await button.trigger('click')
  await flushPromises()
}

async function typeName(wrapper: VueWrapper, name: string) {
  await wrapper.get('form input[role="combobox"]').setValue(name)
}

/** Waits for the planner to finish adding (the Adicionar button is disabled meanwhile). */
async function settle(wrapper: VueWrapper) {
  await vi.waitFor(() =>
    expect(wrapper.get('form button[type="submit"]').attributes('disabled')).toBeUndefined(),
  )
  await flushPromises()
}

async function submitPlanner(wrapper: VueWrapper) {
  await wrapper.get('form').trigger('submit')
  await settle(wrapper)
}

describe('Treino plan (US-1, US-5)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    await seedHistory()
  })
  afterEach(() => dismissFlash())

  it('US-5: the empty day shows the new card and a "Planejar treino" shortcut', async () => {
    const wrapper = await mountScreen()
    expect(wrapper.get('h1').text()).toBe('Treino de hoje')
    expect(wrapper.text()).toContain('Prefere montar a lista antes de começar?')
    expect(wrapper.find('form.planner').exists()).toBe(false)
    wrapper.unmount()
  })

  it('US-1: plans several exercises with Enter, keeps the field focused and the category', async () => {
    const wrapper = await mountScreen()
    await tapText(wrapper, 'Planejar treino')
    expect(wrapper.find('form.planner').exists()).toBe(true)
    // The full card is replaced by the quick-add bar.
    expect(wrapper.findAll('input[role="combobox"]')).toHaveLength(1)

    await wrapper.get('form select').setValue('costas')
    await typeName(wrapper, 'Remada curvada')
    await submitPlanner(wrapper)
    await typeName(wrapper, 'Puxada alta')
    await submitPlanner(wrapper)

    const items = wrapper.findAll('li[data-kind="planned"]')
    expect(items.map((i) => i.find('.item__name').text())).toEqual(['Remada curvada', 'Puxada alta'])
    expect(items.every((i) => i.text().includes('Sem séries ainda'))).toBe(true)
    expect((wrapper.get('form input[role="combobox"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.get('form select').element as HTMLSelectElement).value).toBe('costas')
    expect(wrapper.get('h1').text()).toBe('Treino de costas')

    // Planning never touches the outbox (the plan stays on the device).
    expect(await db.outbox.count()).toBe(1 + 1 + 1) // only the seeded exercise, workout and set
    expect(await listPlan(TODAY)).toHaveLength(2)
    wrapper.unmount()
  })

  it('US-1: a recent exercise enters the plan with one tap and brings its category', async () => {
    const wrapper = await mountScreen()
    await tapText(wrapper, 'Planejar treino')
    await wrapper.get('form input[role="combobox"]').trigger('focus')
    await tapText(wrapper, 'Supino reto')
    await settle(wrapper)

    expect(wrapper.findAll('li[data-kind="planned"]')).toHaveLength(1)
    expect(wrapper.get('h1').text()).toBe('Treino de peito')
    wrapper.unmount()
  })

  it('US-1: duplicate, empty name and the 20-exercise limit show a flash error and add nothing', async () => {
    const wrapper = await mountScreen()
    await tapText(wrapper, 'Planejar treino')

    await typeName(wrapper, 'Supino reto')
    await submitPlanner(wrapper)
    await typeName(wrapper, '  supino   RETO ')
    await submitPlanner(wrapper)
    expect(flashMessage()).toBe('Supino reto já está no treino de hoje.')
    expect(await listPlan(TODAY)).toHaveLength(1)

    await typeName(wrapper, '   ')
    await submitPlanner(wrapper)
    expect(flashMessage()).toBe('Informe o nome do exercício.')

    for (let i = 2; i <= 20; i += 1) {
      await typeName(wrapper, `Exercício ${i}`)
      await submitPlanner(wrapper)
    }
    expect(await listPlan(TODAY)).toHaveLength(20)
    await typeName(wrapper, 'Exercício 21')
    await submitPlanner(wrapper)
    expect(flashMessage()).toBe('Limite de 20 exercícios no treino de hoje.')
    expect(await listPlan(TODAY)).toHaveLength(20)
    wrapper.unmount()
  })

  it('US-5: closing the bar with Pronto and nothing planned goes back to the empty state', async () => {
    const wrapper = await mountScreen()
    await tapText(wrapper, 'Planejar treino')
    await tapText(wrapper, 'Pronto')
    await vi.waitFor(() => expect(wrapper.find('form.planner').exists()).toBe(false))
    expect(wrapper.text()).toContain('Prefere montar a lista antes de começar?')
    wrapper.unmount()
  })

  it('US-5: with planned items the footer offers "+ Exercício" and "Planejar mais"', async () => {
    const wrapper = await mountScreen()
    await tapText(wrapper, 'Planejar treino')
    await typeName(wrapper, 'Rosca direta')
    await submitPlanner(wrapper)
    await tapText(wrapper, 'Pronto')

    const labels = wrapper.findAll('.treino__footer button').map((b) => b.text())
    expect(labels).toEqual(['+ Exercício', 'Planejar mais'])
    expect(wrapper.find('form.planner').exists()).toBe(false)
    wrapper.unmount()
  })

  it('discards planned rows of past days when the screen opens (A9)', async () => {
    await db.plan.add({
      id: `${YESTERDAY}:ontem`,
      date: YESTERDAY,
      name: 'Ontem',
      nameNorm: 'ontem',
      category: 'peito',
      exerciseOrder: 0,
      createdAt: new Date().toISOString(),
    })
    const wrapper = await mountScreen()
    expect(await db.plan.count()).toBe(0)
    wrapper.unmount()
  })

  it('shows a skeleton while Dexie loads, never the empty state first', async () => {
    const wrapper = mount(TreinoView, { attachTo: document.body })
    expect(wrapper.find('.treino__skeleton').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Prefere montar')
    await vi.waitFor(() => expect(wrapper.find('.treino__skeleton').exists()).toBe(false))
    wrapper.unmount()
  })
})
