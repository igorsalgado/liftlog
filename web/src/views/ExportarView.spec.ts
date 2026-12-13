// Acceptance of B-20: the preview built from Dexie matches shared/fixtures/export_*.md and
// "Compartilhar" falls back to text when files cannot be shared.
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/dexie'
import { saveExercise } from '@/db/repositories'
import { isCategory } from '@/domain/categories'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import ExportarView from '@/views/ExportarView.vue'

// Under jsdom `import.meta.url` is not a file URL; in the container web/ is /app and
// shared/ is /shared.
const FIXTURES = resolve(process.cwd(), '../shared/fixtures')
const USER_ID = 'user-1'

interface WorkoutsFixture {
  workouts: { date: string; exercises: { name: string; category: string; sets: [number, number][] }[] }[]
}

function fixtureText(name: string): string {
  return readFileSync(resolve(FIXTURES, name), 'utf-8')
}

async function seed(name: string): Promise<void> {
  const fixture = JSON.parse(fixtureText(name)) as WorkoutsFixture
  for (const workout of fixture.workouts) {
    for (const [order, exercise] of workout.exercises.entries()) {
      if (!isCategory(exercise.category)) throw new Error(`bad category ${exercise.category}`)
      await saveExercise({
        exercise: {
          id: exerciseId(USER_ID, exercise.name),
          name: exercise.name,
          nameNorm: normalize(exercise.name),
          category: exercise.category,
        },
        workout: { id: workoutId(USER_ID, workout.date), date: workout.date },
        exerciseOrder: order,
        sets: exercise.sets.map(([reps, weightKg], i) => ({
          id: newSetId(),
          setNumber: i + 1,
          reps,
          weightKg,
        })),
      })
    }
  }
}

async function mountView() {
  const wrapper = mount(ExportarView, { attachTo: document.body })
  await vi.waitFor(() => expect(wrapper.find('[data-testid="export-preview"]').text()).not.toBe(''))
  return wrapper
}

const LABELS = { 1: 'Hoje', 3: '3 dias', 7: '7 dias' } as const

beforeEach(async () => {
  // Only Date is faked, so IndexedDB callbacks still run. Local noon of 07/12/2026.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 7, 12, 0, 0))
  await Promise.all([db.exercises.clear(), db.workouts.clear(), db.sets.clear(), db.outbox.clear()])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('ExportarView', () => {
  it.each([
    ['workouts_2026-12-07.json', 1, 'export_single_days1.md', 'treino-2026-12-07.md'],
    ['workouts_multi.json', 1, 'export_multi_days1.md', 'treino-2026-12-07.md'],
    ['workouts_multi.json', 3, 'export_multi_days3.md', 'treinos-2026-12-05_07.md'],
    ['workouts_multi.json', 7, 'export_multi_days7.md', 'treinos-2026-12-01_07.md'],
  ] as const)('%s, %d dia(s): prévia igual a %s', async (workouts, days, expected, filename) => {
    await seed(workouts)
    const wrapper = await mountView()
    const option = wrapper.findAll('[role="radio"]').find((b) => b.text() === LABELS[days])
    await option!.trigger('click')
    await vi.waitFor(() => expect(wrapper.get('[data-testid="export-preview"]').element.textContent).toBe(fixtureText(expected)))
    expect(wrapper.find('[data-testid="export-filename"]').text()).toBe(filename)
  })

  it.each([
    ['30 dias', '2026-11-08', 'treinos-2026-11-08_2026-12-07.md'],
    ['90 dias', '2026-09-09', 'treinos-2026-09-09_2026-12-07.md'],
  ])('mostra a janela e o nome do arquivo para %s', async (label, start, filename) => {
    await seed('workouts_multi.json')
    const wrapper = await mountView()
    await wrapper.findAll('[role="radio"]').find((button) => button.text() === label)!.trigger('click')
    await vi.waitFor(() => expect(wrapper.get('[data-testid="export-preview"]').text()).toContain(start))
    expect(wrapper.get('[data-testid="export-filename"]').text()).toBe(filename)
  })

  it('Compartilhar envia o arquivo .md e, se não der, o texto', async () => {
    await seed('workouts_multi.json')
    const wrapper = await mountView()
    const expected = fixtureText('export_multi_days1.md')
    const share = vi.fn().mockResolvedValue(undefined)
    const canShare = vi.fn().mockReturnValue(true)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true })

    await wrapper.find('[data-testid="export-share"]').trigger('click')
    await flushPromises()
    const file = (share.mock.calls[0][0] as ShareData).files![0]
    expect(file.name).toBe('treino-2026-12-07.md')
    expect(file.type).toBe('text/markdown')
    expect(await file.text()).toBe(expected)

    canShare.mockReturnValue(false)
    await wrapper.find('[data-testid="export-share"]').trigger('click')
    await flushPromises()
    expect(share).toHaveBeenLastCalledWith({ text: expected, title: 'treino-2026-12-07.md' })
  })
})
