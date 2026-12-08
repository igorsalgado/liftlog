import 'fake-indexeddb/auto'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { listDay, saveExercise, setMeta } from '@/db/repositories'
import { USER_ID_META_KEY } from '@/db/treinoQueries'
import { addDays } from '@/domain/dates'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import TreinoView from '@/views/TreinoView.vue'
import { localToday } from './format'

const USER = '11111111-1111-4111-8111-111111111111'
const TODAY = localToday()
const YESTERDAY = addDays(TODAY, -1)
const LAST_TIME = [
  { reps: 12, weightKg: 20 },
  { reps: 10, weightKg: 30 },
  { reps: 10, weightKg: 32.5 },
]

async function seedLastWorkout() {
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
    sets: LAST_TIME.map((s, i) => ({ id: newSetId(), setNumber: i + 1, ...s })),
  })
}

/** Every user tap goes through here, so the test can count them. */
function tapper(wrapper: VueWrapper) {
  let taps = 0
  return {
    count: () => taps,
    async tap(selector: string, event: 'click' | 'focus' = 'click') {
      taps += 1
      await wrapper.get(selector).trigger(event)
      await flushPromises()
    },
    async tapText(text: string) {
      taps += 1
      const button = wrapper.findAll('button').find((b) => b.text().includes(text))
      if (!button) throw new Error(`no button "${text}"`)
      await button.trigger('click')
      await flushPromises()
    },
  }
}

async function mountScreen() {
  const wrapper = mount(TreinoView, { attachTo: document.body })
  // Wait for Dexie: the empty day opens the exercise card.
  await vi.waitFor(() => expect(wrapper.find('input[role="combobox"]').exists()).toBe(true))
  await flushPromises()
  return wrapper
}

describe('Treino screen (B-17 acceptance)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    await seedLastWorkout()
  })

  it('repeats the last workout (3 sets) in at most 4 taps', async () => {
    const wrapper = await mountScreen()
    const user = tapper(wrapper)

    await user.tap('input[role="combobox"]', 'focus') // 1: exercise field shows recent ones
    await user.tapText('Supino reto') // 2: pick it, last sets become placeholders
    await vi.waitFor(() =>
      expect(wrapper.findAll('input[inputmode="decimal"]').map((i) => i.attributes('placeholder'))).toEqual(
        ['20', '30', '32,5'],
      ),
    )
    await user.tapText('OK') // 3: save

    expect(user.count()).toBeLessThanOrEqual(4)
    await vi.waitFor(() => expect(wrapper.text()).toContain('12×20 · 10×30 · 10×32,5'))
    const day = await listDay(workoutId(USER, TODAY))
    expect(day?.exercises).toHaveLength(1)
    expect(day?.exercises[0].exercise.name).toBe('Supino reto')
    expect(day?.exercises[0].sets.map(({ reps, weightKg }) => ({ reps, weightKg }))).toEqual(
      LAST_TIME,
    )
    expect(wrapper.get('h1').text()).toBe('Treino de peito')
    wrapper.unmount()
  })

  it('updates the title when the category changes', async () => {
    const wrapper = await mountScreen()
    expect(wrapper.get('h1').text()).toBe('Treino de hoje')

    await wrapper.get('input[role="combobox"]').setValue('Remada curvada')
    expect(wrapper.get('h1').text()).toBe('Treino de peito')

    await wrapper.get('select').setValue('costas')
    expect(wrapper.get('h1').text()).toBe('Treino de costas')
    wrapper.unmount()
  })
})
