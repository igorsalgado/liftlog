import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { deleteSets, saveExercise } from '@/db/repositories'
import RpView from '@/views/RpView.vue'

const SUPINO = { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' as const }
const CRUCIFIXO = { id: 'ex-cruci', name: 'Crucifixo', nameNorm: 'crucifixo', category: 'peito' as const }
const ROSCA = { id: 'ex-rosca', name: 'Rosca direta', nameNorm: 'rosca direta', category: 'biceps' as const }
const DAY1 = { id: 'wk-1', date: '2026-12-01' }
const DAY2 = { id: 'wk-2', date: '2026-12-07' }
const NOW = '2026-12-07T10:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()

  // Supino: 30 kg x 10 on day 1 ties with 30 kg x 10 on day 2 (oldest wins); 30 x 8 loses on reps.
  await saveExercise({
    exercise: SUPINO,
    workout: DAY1,
    exerciseOrder: 0,
    sets: [
      { id: 's1', setNumber: 1, reps: 12, weightKg: 20 },
      { id: 's2', setNumber: 2, reps: 10, weightKg: 30 },
    ],
    now: NOW,
  })
  await saveExercise({
    exercise: SUPINO,
    workout: DAY2,
    exerciseOrder: 0,
    sets: [
      { id: 's3', setNumber: 1, reps: 10, weightKg: 30 },
      { id: 's4', setNumber: 2, reps: 8, weightKg: 30 },
    ],
    now: NOW,
  })
  await saveExercise({
    exercise: CRUCIFIXO,
    workout: DAY2,
    exerciseOrder: 1,
    sets: [
      { id: 's5', setNumber: 1, reps: 12, weightKg: 12.5 },
      { id: 's6', setNumber: 2, reps: 6, weightKg: 50 },
    ],
    now: NOW,
  })
  await saveExercise({
    exercise: ROSCA,
    workout: DAY2,
    exerciseOrder: 2,
    sets: [{ id: 's7', setNumber: 1, reps: 10, weightKg: 14 }],
    now: NOW,
  })
  // A deleted set never counts as a record.
  await deleteSets(['s6'], NOW)
})

async function mountView() {
  const wrapper = mount(RpView)
  await flushPromises()
  return wrapper
}

describe('RpView', () => {
  it('shows the nine categories in the fixed order with their counts', async () => {
    const wrapper = await mountView()
    await vi.waitFor(() => expect(wrapper.findAll('.rp-card__count')).toHaveLength(2))
    const titles = wrapper.findAll('.rp-card__title').map((h) => h.text())
    expect(titles).toEqual([
      'bíceps', 'tríceps', 'ombro', 'costas', 'quadríceps', 'posterior de coxa', 'glúteos', 'panturrilhas', 'peito',
    ])

    const cards = wrapper.findAll('.rp-card')
    expect(cards[0].find('.rp-card__count').text()).toBe('1 exercício')
    expect(cards[8].find('.rp-card__count').text()).toBe('2 exercícios')
    for (const card of cards.slice(1, -1)) {
      expect(card.text()).toContain('Nenhum registro ainda')
    }
  })

  it('lists each record by weight desc with date, weight and reps', async () => {
    const wrapper = await mountView()
    await vi.waitFor(() => expect(wrapper.findAll('.rp-row')).toHaveLength(3))
    const peito = wrapper.findAll('.rp-card')[8]
    const rows = peito.findAll('.rp-row').map((row) => ({
      name: row.find('.rp-row__name').text(),
      date: row.find('.rp-row__date').text(),
      weight: row.find('.rp-row__weight').text(),
      reps: row.find('.rp-row__reps').text(),
    }))
    expect(rows).toEqual([
      { name: 'Supino reto', date: '01/12/2026', weight: '30 kg', reps: '× 10 reps' },
      { name: 'Crucifixo', date: '07/12/2026', weight: '12,5 kg', reps: '× 12 reps' },
    ])
  })

  it('shows every category empty when there is no data', async () => {
    await db.sets.clear()
    const wrapper = await mountView()
    expect(wrapper.findAll('.rp-card__empty')).toHaveLength(9)
  })

  it('updates personal records after a local pull without remounting', async () => {
    await db.sets.clear()
    const wrapper = await mountView()
    expect(wrapper.findAll('.rp-row')).toHaveLength(0)
    await db.sets.put({
      id: 'pulled', workoutId: DAY2.id, exerciseId: SUPINO.id, exerciseOrder: 0,
      setNumber: 1, reps: 10, weightKg: 42, updatedAt: NOW, deletedAt: null,
    })
    await vi.waitFor(() => expect(wrapper.get('.rp-row__weight').text()).toBe('42 kg'))
    wrapper.unmount()
  })
})
