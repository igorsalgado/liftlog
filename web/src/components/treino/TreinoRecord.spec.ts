import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissFlash, useFlash } from '@/composables/useFlash'
import { db } from '@/db/dexie'
import { planExercise } from '@/db/plan'
import { listDay, saveExercise, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import { addDays } from '@/domain/dates'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import { formatProgress } from '@/domain/performance'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()
const YESTERDAY = addDays(TODAY, -1)
const FEW_DAYS_AGO = addDays(TODAY, -5)

type Seed = { name: string; category: 'peito' | 'biceps'; date: string; weights: number[] }

async function seed(entries: Seed[], planned: string[] = []) {
  await setMeta(USER_ID_META_KEY, USER)
  let order = 0
  for (const e of entries) {
    await saveExercise({
      exercise: {
        id: exerciseId(USER, e.name),
        name: e.name,
        nameNorm: e.name.toLowerCase(),
        category: e.category,
      },
      workout: { id: workoutId(USER, e.date), date: e.date },
      exerciseOrder: order++,
      sets: e.weights.map((weightKg, i) => ({ id: newSetId(), setNumber: i + 1, reps: 10, weightKg })),
    })
  }
  for (const name of planned) await planExercise({ userId: USER, date: TODAY, name, category: 'peito' })
}

const current = () => useFlash().current.value

async function mountList() {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('li[data-kind]').exists()).toBe(true))
  await flushPromises()
  return wrapper
}

async function registerFirst(wrapper: VueWrapper, name: string, reps: string, kg: string) {
  const li = wrapper.findAll('li[data-kind]').find((l) => l.find('.item__name').text() === name)!
  const toggle = li.get('.item__toggle')
  if (toggle.attributes('aria-expanded') === 'false') await toggle.trigger('click')
  const [repsInput, kgInput] = li.findAll<HTMLInputElement>('input')
  await repsInput.setValue(reps)
  await kgInput.setValue(kg)
  await li.get('.next__register').trigger('click')
  await flushPromises()
}

describe('"Novo RP!" on the Treino screen (B-37)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
  afterEach(() => dismissFlash())

  it('registering a heavier set replaces the success flash with the record flash and keeps Desfazer', async () => {
    await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }], ['Supino reto'])
    const wrapper = await mountList()
    await registerFirst(wrapper, 'Supino reto', '10', '66')
    await vi.waitFor(() => expect(current()?.kind).toBe('record'))

    // Supino 60 -> 66 is the only comparable exercise of Peito: ln(1.1) = +9,5%.
    await vi.waitFor(() => expect(current()?.message).toBe('Novo RP! · Peito +9,5% no período (90 dias)'))
    expect(current()?.detail).toBe('Supino reto 66 kg (antes 60 kg)')
    expect(current()?.action?.label).toBe('Desfazer')
    wrapper.unmount()
  })

  it('a tie or a lighter set keeps the usual "Série N registrada."', async () => {
    await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }], ['Supino reto'])
    const wrapper = await mountList()
    await registerFirst(wrapper, 'Supino reto', '10', '60')
    await vi.waitFor(() => expect(current()?.message).toBe('Série 1 registrada.'))
    expect(current()?.kind).toBe('success')
    wrapper.unmount()
  })

  it('the first session of an exercise does not flash', async () => {
    await seed([], ['Crucifixo'])
    const wrapper = await mountList()
    await registerFirst(wrapper, 'Crucifixo', '10', '40')
    await vi.waitFor(() => expect(current()?.message).toBe('Série 1 registrada.'))
    wrapper.unmount()
  })

  it('Desfazer on the record flash removes the set, and registering again flashes again', async () => {
    await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }], ['Supino reto'])
    const wrapper = await mountList()
    await registerFirst(wrapper, 'Supino reto', '10', '66')
    await vi.waitFor(() => expect(current()?.kind).toBe('record'))

    await useFlash().runAction()
    await flushPromises()
    expect((await listDay(workoutId(USER, TODAY)))?.exercises ?? []).toHaveLength(0)

    await registerFirst(wrapper, 'Supino reto', '10', '66')
    await vi.waitFor(() => expect(current()?.kind).toBe('record'))
    wrapper.unmount()
  })

  it('the percentage is the one of the Desempenho screen, including tiny values shown as 0,0%', async () => {
    // Crucifixo is flat with a lot of volume; the new Supino record barely moves Peito.
    await seed([
      { name: 'Crucifixo', category: 'peito', date: FEW_DAYS_AGO, weights: [100, 100, 100] },
      { name: 'Crucifixo', category: 'peito', date: YESTERDAY, weights: [100, 100, 100] },
      { name: 'Supino reto', category: 'peito', date: FEW_DAYS_AGO, weights: [1] },
      { name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [1] },
    ], ['Supino reto'])
    const wrapper = await mountList()
    await registerFirst(wrapper, 'Supino reto', '10', '1,01')
    await vi.waitFor(() => expect(current()?.kind).toBe('record'))
    await vi.waitFor(() => expect(current()?.message).toBe(`Novo RP! · Peito ${formatProgress(0.00004)} no período (90 dias)`))
    expect(current()?.message).toContain(' 0,0% ')
    wrapper.unmount()
  })

  it('writes nothing to the outbox beyond the set itself', async () => {
    await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }], ['Supino reto'])
    const wrapper = await mountList()
    await db.outbox.clear()
    await registerFirst(wrapper, 'Supino reto', '10', '66')
    await vi.waitFor(() => expect(current()?.kind).toBe('record'))
    expect((await db.outbox.toArray()).map((e) => e.entity).sort()).toEqual(['sets', 'workouts'])
    wrapper.unmount()
  })

  describe('card OK', () => {
    async function mountCard() {
      const wrapper = mount(TreinoView, { attachTo: document.body })
      await vi.waitFor(() => expect(wrapper.find('input[role="combobox"]').exists()).toBe(true))
      await flushPromises()
      return wrapper
    }

    async function saveCard(wrapper: VueWrapper, name: string, weights: string[]) {
      await wrapper.get('input[role="combobox"]').setValue(name)
      // The card starts with one row; add the others with "Mais uma série".
      for (let i = 1; i < weights.length; i++) {
        await wrapper.get('button[aria-label="Mais uma série"]').trigger('click')
      }
      const reps = wrapper.findAll<HTMLInputElement>('input[inputmode="numeric"]')
      const kgs = wrapper.findAll<HTMLInputElement>('input[inputmode="decimal"]')
      for (const [i, kg] of weights.entries()) {
        await reps[i].setValue('10')
        await kgs[i].setValue(kg)
      }
      await wrapper.get('.card__ok').trigger('click')
      await flushPromises()
    }

    it('saving a card with a new record flashes once, with the best set', async () => {
      await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }])
      const wrapper = await mountCard()
      await saveCard(wrapper, 'Supino reto', ['62', '66', '64'])
      await vi.waitFor(() => expect(current()?.kind).toBe('record'))

      expect(current()?.message).toContain('Novo RP! · Peito')
      expect(current()?.detail).toContain('Supino reto 66 kg')
      expect(current()?.action?.label).toBe('Desfazer')
      wrapper.unmount()
    })

    it('saving without a new record keeps "Exercício salvo"', async () => {
      await seed([{ name: 'Supino reto', category: 'peito', date: YESTERDAY, weights: [60] }])
      const wrapper = await mountCard()
      await saveCard(wrapper, 'Supino reto', ['60'])
      await vi.waitFor(() => expect(current()?.message).toBe('Exercício salvo'))
      expect(current()?.kind).toBe('success')
      wrapper.unmount()
    })
  })
})
