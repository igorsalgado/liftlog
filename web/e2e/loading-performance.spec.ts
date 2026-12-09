import { writeFile } from 'node:fs/promises'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import type { ExerciseRecord, SetRecord, WorkoutRecord } from '../src/db/types'
import {
  flash, goOffline, login, newDevice, openTab, registerSet, saveCard, uniqueEmail, waitForSync,
} from './helpers'

async function seedLocalHistory(page: Page, pastSeries: number): Promise<void> {
  await page.evaluate(async ({ pastSeries, modules }) => {
    const [{ db }, { currentUserId }, { exerciseId, workoutId }, { addDays }, { localToday }] =
      await Promise.all(modules.map((path) => import(/* @vite-ignore */ path)))
    const owner = await currentUserId()
    const today = localToday()
    const now = new Date().toISOString()
    const active = { updatedAt: now, deletedAt: null }
    const exercises: ExerciseRecord[] = Array.from({ length: 5 }, (_, index) => {
      const name = index === 0 ? 'Supino de teste' : `Exercício de teste ${index}`
      return { ...active, id: exerciseId(owner, name), name, nameNorm: name.toLowerCase(), category: 'peito' }
    })
    const workouts: WorkoutRecord[] = []
    const sets: SetRecord[] = []
    for (let age = 0; age <= Math.ceil(pastSeries / 20); age += 1) {
      const date = addDays(today, -age)
      const id = workoutId(owner, date)
      workouts.push({ ...active, id, date })
      const count = age === 0 ? 1 : Math.min(20, pastSeries - (age - 1) * 20)
      for (let index = 0; index < count; index += 1) {
        const slot = Math.floor(index / 4)
        sets.push({
          ...active, id: crypto.randomUUID(), workoutId: id, exerciseId: exercises[slot].id,
          exerciseOrder: slot, setNumber: index % 4 + 1, reps: 8, weightKg: 20,
        })
      }
    }
    // Direct seed represents rows already downloaded. There is no work queued for the API.
    await db.transaction('rw', [db.exercises, db.workouts, db.sets], async () => {
      await db.exercises.bulkPut(exercises)
      await db.workouts.bulkPut(workouts)
      await db.sets.bulkPut(sets)
    })
  }, {
    pastSeries,
    modules: [
      '/src/db/dexie.ts', '/src/db/treinoQueries.ts', '/src/domain/ids.ts', '/src/domain/dates.ts',
      '/src/components/treino/format.ts',
    ],
  })
}

async function attachTimings(result: TestInfo, timings: Record<string, number>): Promise<void> {
  const path = result.outputPath('loading-timings.json')
  await writeFile(path, JSON.stringify(timings))
  await result.attach('loading-timings.json', {
    path,
    contentType: 'application/json',
  })
}

for (const pastSeries of [0, 20_000]) {
  test(`opens cached training and saves offline with ${pastSeries} past sets`, async ({ page, context }, result) => {
    await login(page, uniqueEmail('local-loading'))
    await seedLocalHistory(page, pastSeries)
    let release = () => {}
    const waitForNetwork = new Promise<void>((resolve) => { release = resolve })
    await page.route(/\/api\/v1\/(me|sync)$/, async (route) => {
      await waitForNetwork
      await route.continue().catch(() => {})
    })

    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByText('Supino de teste', { exact: true })).toBeVisible()
      const navigationToWorkoutMs = await page.evaluate(() => performance.now())
      await goOffline(context, page)
      await page.evaluate(() => {
        document.addEventListener('click', (event) => {
          const button = (event.target as Element).closest('button')
          if (button?.textContent?.trim() === 'Registrar série 2') performance.mark('register-click')
        }, { capture: true })
      })
      await registerSet(page, 'Supino de teste', { reps: 8, kg: 20 })
      await expect(flash(page)).toContainText('Série 2 registrada.')
      const saveToFeedbackMs = await page.evaluate(() => performance.measure('register-feedback', 'register-click').duration)
      await attachTimings(result, { pastSeries, navigationToWorkoutMs, saveToFeedbackMs })
    } finally {
      release()
    }
  })
}

test('first pull refreshes an open history after its data commits', async ({ page, browser, baseURL }, result) => {
  const email = uniqueEmail('first-pull')
  await login(page, email)
  await saveCard(page, { name: 'Supino de outro aparelho', category: 'peito', sets: [[8, 20]] })
  await waitForSync(page)

  const receiver = await newDevice(browser, baseURL)
  let release = () => {}
  const expectedPull = new Promise<void>((resolve) => { release = resolve })
  try {
    const second = await receiver.newPage()
    await second.route('**/api/v1/sync', async (route) => {
      await expectedPull
      await route.continue()
    })
    await second.goto('/login?dev')
    await second.getByLabel('E-mail').fill(email)
    await second.getByRole('button', { name: 'Entrar (desenvolvimento)' }).click()
    await openTab(second, 'Histórico')
    const workout = second.getByRole('button', { name: /Treino de peito/ })
    await expect(second.getByRole('status').filter({ hasText: 'Sincronizando seus treinos' })).toBeVisible()
    await expect(workout).toHaveCount(0)
    await second.evaluate(async (path) => {
      const { db } = await import(/* @vite-ignore */ path)
      db.sets.hook('creating', (_key: unknown, _row: unknown, transaction: { on: (event: string, fn: () => void) => void }) => {
        transaction.on('complete', () => performance.mark('pull-commit'))
      })
    }, '/src/db/dexie.ts')
    release()
    await expect(workout).toBeVisible()
    const commitToHistoryMs = await second.evaluate(() => performance.measure('history-painted', 'pull-commit').duration)
    await attachTimings(result, { commitToHistoryMs })
  } finally {
    release()
    await receiver.close()
  }
})
