import { expect, test } from '@playwright/test'
import {
  flash,
  goOffline,
  goOnline,
  login,
  newDevice,
  openTab,
  outboxCount,
  pageToday,
  registerSet,
  saveCard,
  serverExport,
  serverWorkouts,
  uniqueEmail,
  waitForSync,
  weekdayOf,
} from './helpers'

// B-22: login -> register -> airplane mode -> register -> back online -> sync -> history -> export.
test('registers online and offline, syncs, and history and export agree', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const email = uniqueEmail('flow')
  await login(page, email)
  const today = await pageToday(page)

  // Online: one exercise through the card.
  await saveCard(page, {
    name: 'Supino reto',
    category: 'peito',
    sets: [
      [12, 20],
      [10, 20],
      [10, 22.5],
    ],
  })
  await expect(flash(page)).toContainText('Exercício salvo')
  await waitForSync(page)
  expect(await serverWorkouts(page, today, today)).toHaveLength(1)

  // Airplane mode: a fourth set on the same exercise and a second exercise.
  await goOffline(context, page)
  await registerSet(page, 'Supino reto', { reps: 8, kg: 22.5 })
  await expect(flash(page)).toContainText('Série 4 registrada.')
  await page.getByRole('button', { name: '+ Exercício' }).click()
  await saveCard(page, {
    name: 'Remada curvada',
    category: 'costas',
    sets: [
      [10, 30],
      [10, 30],
      [10, 30],
    ],
  })
  await expect(flash(page)).toContainText('Exercício salvo')
  await expect.poll(() => outboxCount(page)).toBeGreaterThan(0)

  // Back online: the engine sends everything on its own.
  await goOnline(context)
  await waitForSync(page)
  const onServer = await serverWorkouts(page, today, today)
  expect(onServer).toHaveLength(1)
  expect(onServer[0].title).toBe('Treino de peito e costas')
  expect(onServer[0].set_count).toBe(7)

  // History shows the merged day.
  await openTab(page, 'Histórico')
  await page.getByRole('button', { name: /Treino de peito e costas/ }).click()
  await expect(page.getByText('12×20 · 10×20 · 10×22,5 · 8×22,5')).toBeVisible()
  await expect(page.getByText('10×30 · 10×30 · 10×30')).toBeVisible()

  // Export: exact text, and identical to the one the server renders from what it received.
  await openTab(page, 'Exportar')
  const [dd, mm, yyyy] = [today.slice(8), today.slice(5, 7), today.slice(0, 4)]
  const expected = [
    '---',
    `periodo: ${today}`,
    'treinos: 1',
    'categorias: [peito, costas]',
    '---',
    `# Treino de peito e costas — ${weekdayOf(today)} ${dd}/${mm}/${yyyy}`,
    '',
    '| Categoria | Exercício | Séries (reps×kg) | Máx. (kg) |',
    '|---|---|---|---|',
    '| Peito | Supino reto | 12×20 · 10×20 · 10×22,5 · 8×22,5 | 22,5 |',
    '| Costas | Remada curvada | 10×30 ×3 | 30 |',
    '',
    '**RP:** Supino reto 22,5 kg × 10 · Remada curvada 30 kg × 10',
    '',
  ].join('\n')
  await expect(page.getByTestId('export-preview')).toHaveText(expected.trimEnd())
  expect(await serverExport(page, 1, today)).toBe(expected)

  // A second device that signs in with the same account receives the data.
  const second = await newDevice(browser, baseURL)
  const other = await second.newPage()
  await login(other, email)
  await expect(other.getByText('Remada curvada')).toBeVisible()
  await second.close()
})

test('keeps pending data with its owner when the session expires and the account changes', async ({ page, context }) => {
  const owner = uniqueEmail('cache-owner')
  await login(page, owner)
  await goOffline(context, page)
  await saveCard(page, { name: 'Treino pendente da conta original', category: 'peito', sets: [[8, 20]] })
  await expect(flash(page)).toContainText('Exercício salvo')
  await expect.poll(() => outboxCount(page)).toBeGreaterThan(0)

  await context.clearCookies()
  await goOnline(context)
  await expect(page).toHaveURL(/\/login(?:\?|$)/)

  await login(page, uniqueEmail('cache-other'))
  await expect(page.getByText('Treino pendente da conta original', { exact: true })).toHaveCount(0)
  expect(await outboxCount(page)).toBe(0)
  const today = await pageToday(page)
  expect(await serverWorkouts(page, today, today)).toEqual([])

  // Expire the second test session so we can return to the original account on this device.
  await context.clearCookies()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(/\/login(?:\?|$)/)
  await login(page, owner)
  await expect(page.getByText('Treino pendente da conta original', { exact: true })).toBeVisible()
  await waitForSync(page)
  const workouts = await serverWorkouts(page, today, today)
  expect(workouts[0]?.exercises[0]?.name).toBe('Treino pendente da conta original')
})
