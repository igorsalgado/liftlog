import { randomUUID } from 'node:crypto'
import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { MOBILE } from './device'

export type Category = 'peito' | 'ombro' | 'costas' | 'pernas' | 'braco'

export interface SeedExercise {
  name: string
  category: Category
  /** `[reps, kg]` per set, in order. */
  sets: Array<[number, number]>
}

export interface SeedWorkout {
  /** 0 = today. */
  daysAgo: number
  exercises: SeedExercise[]
}

const CATEGORY_LABEL: Record<Category, string> = {
  peito: 'Peito',
  ombro: 'Ombro',
  costas: 'Costas',
  pernas: 'Pernas',
  braco: 'Braço',
}

// Modules of the app that the tests call from the page (served by the Vite dev server).
const APP_MODULES = {
  repositories: '/src/db/repositories.ts',
  dexie: '/src/db/dexie.ts',
  queries: '/src/db/treinoQueries.ts',
  ids: '/src/domain/ids.ts',
  dates: '/src/domain/dates.ts',
  normalize: '/src/domain/normalize.ts',
  format: '/src/components/treino/format.ts',
} as const

export const uniqueEmail = (label: string): string =>
  `e2e-${label}-${randomUUID().slice(0, 8)}@example.com`

// ---------------------------------------------------------------------------------------------
// Session and navigation
// ---------------------------------------------------------------------------------------------

/** Dev login (`/login?dev`), then lands on Treino with the app modules ready for the tests. */
export async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login?dev')
  await page.getByLabel('E-mail').fill(email)
  await page.getByRole('button', { name: 'Entrar (desenvolvimento)' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('tablist', { name: 'Navegação principal' })).toBeVisible()
  await warmUp(page)
}

/**
 * Loads once everything the page may need while offline. The Vite dev server has no service
 * worker, so lazy route chunks and helper modules would otherwise fail to load without network.
 */
export async function warmUp(page: Page): Promise<void> {
  await page.evaluate(async (modules) => {
    await Promise.all(Object.values(modules).map((path) => import(/* @vite-ignore */ path)))
  }, APP_MODULES)
  for (const name of ['Histórico', 'RP', 'Exportar', 'Perfil', 'Treino'] as const) {
    await openTab(page, name)
  }
}

/** Client-side navigation through the tab bar (works offline). */
export async function openTab(page: Page, name: 'Histórico' | 'RP' | 'Treino' | 'Exportar' | 'Perfil') {
  await page.getByRole('tablist', { name: 'Navegação principal' }).getByRole('tab', { name, exact: true }).click()
  const headings: Record<string, string | RegExp> = {
    Histórico: 'Histórico',
    RP: 'Recordes pessoais',
    Exportar: 'Exportar',
    Perfil: 'Perfil',
    Treino: /Hoje · /,
  }
  const expected = headings[name]
  if (name === 'Treino') await expect(page.getByText(expected)).toBeVisible()
  else await expect(page.getByRole('heading', { level: 1, name: expected })).toBeVisible()
}

/** Airplane mode: the browser reports offline and every request fails. */
export async function goOffline(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(true)
  await expect(syncChip(page)).toContainText(/Offline/)
}

export async function goOnline(context: BrowserContext): Promise<void> {
  await context.setOffline(false)
}

// ---------------------------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------------------------

export const syncChip = (page: Page): Locator => page.locator('.sync-chip')
export const flash = (page: Page): Locator => page.locator('.flash')

// ---------------------------------------------------------------------------------------------
// Dates (the page's local calendar day, never the test runner's)
// ---------------------------------------------------------------------------------------------

export async function pageToday(page: Page): Promise<string> {
  return page.evaluate(async (path) => {
    const { localToday } = await import(/* @vite-ignore */ path)
    return localToday() as string
  }, APP_MODULES.format)
}

export async function dateDaysAgo(page: Page, days: number): Promise<string> {
  return page.evaluate(
    async ({ format, dates, days }) => {
      const { localToday } = await import(/* @vite-ignore */ format)
      const { addDays } = await import(/* @vite-ignore */ dates)
      return addDays(localToday(), -days) as string
    },
    { format: APP_MODULES.format, dates: APP_MODULES.dates, days },
  )
}

/** `2026-12-07` -> `07/12`. */
export const dayMonth = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
export const weekdayOf = (date: string): string =>
  WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]

// ---------------------------------------------------------------------------------------------
// Local data (Dexie) and server
// ---------------------------------------------------------------------------------------------

/**
 * Writes past workouts through the app's own repository (same code path as the OK button, with
 * the sets queued in the outbox). Reload the page afterwards so the screens read them.
 */
export async function seedWorkouts(page: Page, workouts: SeedWorkout[]): Promise<void> {
  await page.evaluate(
    async ({ modules, workouts }) => {
      const load = (path: string) => import(/* @vite-ignore */ path)
      const [repositories, queries, ids, dates, normalize, format] = await Promise.all([
        load(modules.repositories),
        load(modules.queries),
        load(modules.ids),
        load(modules.dates),
        load(modules.normalize),
        load(modules.format),
      ])
      const userId: string = await queries.currentUserId()
      for (const workout of workouts) {
        const date: string = dates.addDays(format.localToday(), -workout.daysAgo)
        for (const [order, exercise] of workout.exercises.entries()) {
          await repositories.saveExercise({
            exercise: {
              id: ids.exerciseId(userId, exercise.name),
              name: exercise.name,
              nameNorm: normalize.normalize(exercise.name),
              category: exercise.category,
            },
            workout: { id: ids.workoutId(userId, date), date },
            exerciseOrder: order,
            sets: exercise.sets.map(([reps, weightKg], index) => ({
              id: ids.newSetId(),
              setNumber: index + 1,
              reps,
              weightKg,
            })),
          })
        }
      }
    },
    { modules: APP_MODULES, workouts },
  )
}

/** Rows still waiting in the outbox (0 once the server acknowledged everything). */
export async function outboxCount(page: Page): Promise<number> {
  return page.evaluate(async (path) => {
    const { db } = await import(/* @vite-ignore */ path)
    return (await db.outbox.count()) as number
  }, APP_MODULES.dexie)
}

/** Waits until the sync engine emptied the outbox (needs the network). */
export async function waitForSync(page: Page): Promise<void> {
  await expect.poll(() => outboxCount(page), { timeout: 20_000 }).toBe(0)
  await expect(syncChip(page)).toHaveText('Salvo')
}

export interface ServerWorkout {
  id: string
  date: string
  title: string
  exercise_count: number
  set_count: number
  exercises: Array<{
    name: string
    category: string
    sets: Array<{ set_number: number; reps: number; weight_kg: number }>
  }>
}

/** What the server holds for the signed-in user (uses the page's session cookie). */
export async function serverWorkouts(page: Page, from: string, to: string): Promise<ServerWorkout[]> {
  const response = await page.request.get('/api/v1/workouts', { params: { from, to, today: to } })
  expect(response.ok()).toBe(true)
  return (await response.json()) as ServerWorkout[]
}

export async function serverExport(page: Page, days: 1 | 3 | 7, today: string): Promise<string> {
  const response = await page.request.get('/api/v1/export', { params: { days, today } })
  expect(response.ok()).toBe(true)
  return response.text()
}

// ---------------------------------------------------------------------------------------------
// Treino screen actions
// ---------------------------------------------------------------------------------------------

/** Formats a weight the way the UI does (`22.5` -> `22,5`). */
export const kgText = (kg: number): string => String(kg).replace('.', ',')

/**
 * Fills the open "new exercise" card and presses OK. Adjusts the number of sets to the rows given.
 */
export async function saveCard(page: Page, exercise: SeedExercise): Promise<void> {
  const card = page.getByRole('region', { name: 'Exercício atual' })
  await card.getByRole('combobox', { name: 'Exercício' }).fill(exercise.name)
  await card.getByLabel('Categoria').selectOption({ label: CATEGORY_LABEL[exercise.category] })
  const rows = card.getByRole('listitem')
  while ((await rows.count()) < exercise.sets.length) {
    await card.getByRole('button', { name: 'Mais uma série' }).click()
  }
  while ((await rows.count()) > exercise.sets.length) {
    await card.getByRole('button', { name: 'Menos uma série' }).click()
  }
  for (const [index, [reps, kg]] of exercise.sets.entries()) {
    await card.getByLabel(`Reps da série ${index + 1}`).fill(String(reps))
    await card.getByLabel(`Kg da série ${index + 1}`).fill(kgText(kg))
  }
  await card.getByRole('button', { name: 'OK', exact: true }).click()
}

/** Opens the planner from the empty state or from the footer and adds the exercises. */
export async function planExercises(
  page: Page,
  exercises: Array<{ name: string; category: Category }>,
): Promise<void> {
  const open = page.getByRole('button', { name: /^(Planejar treino|Planejar mais)$/ })
  await open.click()
  const planner = page.getByRole('form', { name: 'Adicionar exercícios' })
  for (const exercise of exercises) {
    await planner.getByRole('combobox', { name: 'Exercício' }).fill(exercise.name)
    await planner.getByLabel('Categoria').selectOption({ label: CATEGORY_LABEL[exercise.category] })
    // Enter submits like the keyboard's "done"; the suggestion list may cover the button.
    await planner.getByRole('combobox', { name: 'Exercício' }).press('Enter')
    await expect(planner.getByRole('combobox', { name: 'Exercício' })).toHaveValue('')
  }
  await planner.getByRole('button', { name: 'Pronto' }).click()
}

/** The list item of an exercise on the Treino screen. */
export const treinoItem = (page: Page, name: string): Locator =>
  page.getByRole('list', { name: 'Exercícios de hoje' }).getByRole('listitem').filter({
    has: page.getByText(name, { exact: true }),
  })

/** Expands the item (if needed), fills the next-set row and presses "Registrar série N". */
export async function registerSet(
  page: Page,
  name: string,
  set: { reps: number; kg: number },
): Promise<void> {
  const item = treinoItem(page, name)
  const head = item.locator('.item__toggle')
  await expect(head).toBeVisible()
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
  const register = item.getByRole('button', { name: /^Registrar série \d+$/ })
  await expect(register).toBeVisible()
  const number = (await register.innerText()).replace(/\D/g, '')
  await item.getByLabel(`Reps da série ${number}`).fill(String(set.reps))
  await item.getByLabel(`Kg da série ${number}`).fill(kgText(set.kg))
  await register.click()
}

export const undoButton = (page: Page): Locator => flash(page).getByRole('button', { name: 'Desfazer' })

/** A second, independent device (own storage) with the same mobile profile. */
export async function newDevice(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
  return browser.newContext({ ...MOBILE, baseURL })
}

/** Local rows that the plan must never touch: exercises, workouts and the plan itself. */
export async function storedRows(page: Page) {
  return page.evaluate(async (path) => {
    const { db } = await import(/* @vite-ignore */ path)
    return {
      exercises: (await db.exercises.toArray()).map((e: { name: string }) => e.name) as string[],
      workouts: (await db.workouts.toArray()) as unknown[],
      planned: (await db.plan.count()) as number,
    }
  }, APP_MODULES.dexie)
}
