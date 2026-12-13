import { expect, test } from '@playwright/test'
import {
  dateDaysAgo,
  dayMonth,
  flash,
  goOffline,
  goOnline,
  login,
  newDevice,
  openTab,
  outboxCount,
  seedWorkouts,
  serverWorkouts,
  uniqueEmail,
  undoButton,
  waitForSync,
  warmUp,
} from './helpers'

// B-45 (b): edit and remove sets in the history offline, undo, sync, and see it on a second device.
test('edits and removes sets in the history offline, with Desfazer, and syncs', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const email = uniqueEmail('edit')
  await login(page, email)
  await seedWorkouts(page, [
    {
      daysAgo: 3,
      exercises: [
        { name: 'Supino reto', category: 'peito', sets: [[12, 20], [10, 20], [10, 22.5]] },
        { name: 'Remada curvada', category: 'costas', sets: [[10, 30], [10, 30]] },
      ],
    },
  ])
  const date = await dateDaysAgo(page, 3)
  const short = dayMonth(date)
  await page.reload()
  await waitForSync(page)
  await warmUp(page)
  await goOffline(context, page)

  await openTab(page, 'Histórico')
  await page.getByRole('button', { name: /Treino de peito e costas/ }).click()
  const supinoSets = page.locator('.day__exercise', { hasText: 'Supino reto' }).locator('.day__sets')
  await expect(supinoSets).toHaveText('12×20 · 10×20 · 10×22,5')

  // Editor: the current record is marked before saving.
  await page.getByRole('button', { name: 'Editar exercício Supino reto' }).click()
  const editor = page.getByRole('group', { name: 'Supino reto' })
  await expect(editor).toContainText('RP atual')
  await expect(editor.getByRole('button', { name: 'Salvar' })).toBeDisabled()

  // Invalid value: inline error, nothing saved.
  await editor.getByLabel('Carga da série 1 em kg').fill('1000')
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(editor).toContainText('Informe a carga em kg (0 a 999,99).')
  expect(await outboxCount(page)).toBe(0)

  // Valid edit: two sets change.
  await editor.getByLabel('Carga da série 1 em kg').fill('21')
  await editor.getByLabel('Repetições da série 2').fill('12')
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(flash(page)).toContainText('Séries de Supino reto atualizadas.')
  await expect(supinoSets).toHaveText('12×21 · 12×20 · 10×22,5')
  await expect.poll(() => outboxCount(page)).toBe(2)

  // Desfazer restores the values.
  await undoButton(page).click()
  await expect(supinoSets).toHaveText('12×20 · 10×20 · 10×22,5')

  // Remove a set from the middle: the next ones are renumbered; Desfazer brings it back.
  await page.getByRole('button', { name: 'Editar exercício Supino reto' }).click()
  await editor.getByRole('button', { name: 'Remover série 2' }).click()
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(flash(page)).toContainText('Série removida.')
  await expect(supinoSets).toHaveText('12×20 · 10×22,5')
  await undoButton(page).click()
  await expect(supinoSets).toHaveText('12×20 · 10×20 · 10×22,5')

  // Do it for real this time (no undo).
  await page.getByRole('button', { name: 'Editar exercício Supino reto' }).click()
  await editor.getByRole('button', { name: 'Remover série 2' }).click()
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(supinoSets).toHaveText('12×20 · 10×22,5')

  // Deleting a whole exercise asks for confirmation; cancelling keeps it.
  await page.getByRole('button', { name: 'Editar exercício Remada curvada' }).click()
  await page.getByRole('button', { name: 'Apagar exercício deste dia' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Apagar Remada curvada de ${short}?`)
  await expect(dialog).toContainText('As 2 séries serão removidas.')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page.getByRole('group', { name: 'Remada curvada' })).toBeVisible()
  await page.getByRole('button', { name: 'Apagar exercício deste dia' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Apagar' }).click()
  await expect(flash(page)).toContainText(`Remada curvada removido de ${short}.`)
  await expect(page.locator('.day__name', { hasText: 'Remada curvada' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Treino de peito/ })).toBeVisible()

  // Everything above is pending; back online it reaches the server.
  expect(await outboxCount(page)).toBeGreaterThan(0)
  await openTab(page, 'Treino')
  await goOnline(context)
  await waitForSync(page)
  const onServer = await serverWorkouts(page, date, date)
  expect(onServer).toHaveLength(1)
  expect(onServer[0].title).toBe('Treino de peito')
  expect(onServer[0].exercises.map((e) => e.name)).toEqual(['Supino reto'])
  expect(onServer[0].exercises[0].sets).toEqual([
    { set_number: 1, reps: 12, weight_kg: 20 },
    { set_number: 2, reps: 10, weight_kg: 22.5 },
  ])

  // A second device sees the edited state.
  const second = await newDevice(browser, baseURL)
  const other = await second.newPage()
  await login(other, email)
  await openTab(other, 'Histórico')
  await expect(other.getByRole('button', { name: /Treino de peito/ })).toBeVisible()
  await other.getByRole('button', { name: /Treino de peito/ }).click()
  await expect(other.locator('.day__sets')).toHaveText('12×20 · 10×22,5')
  await expect(other.locator('.day__name', { hasText: 'Remada curvada' })).toHaveCount(0)
  await second.close()
})

test('renames an exercise in history offline, keeps its sets and syncs the selected workout', async ({
  page, context,
}) => {
  await login(page, uniqueEmail('history-name'))
  await seedWorkouts(page, [2, 4].map((daysAgo) => ({
    daysAgo,
    exercises: [{ name: 'Supino reto', category: 'peito', sets: [[12, 20], [10, 22.5]] }],
  })))
  const editedDay = await dateDaysAgo(page, 2)
  const otherDay = await dateDaysAgo(page, 4)
  await waitForSync(page)
  await goOffline(context, page)
  await openTab(page, 'Histórico')

  const edited = page.locator('.day').first()
  await edited.getByRole('button', { name: /Treino de peito/ }).click()
  const edit = async () => {
    await edited.getByRole('button', { name: 'Editar exercício Supino reto' }).click()
    await edited.getByLabel('Nome do exercício').fill('Supino com halteres')
    await edited.getByRole('button', { name: 'Salvar' }).click()
  }
  await edit()
  await expect(edited.locator('.day__name')).toHaveText('Supino com halteres')
  await expect(edited.locator('.day__sets')).toHaveText('12×20 · 10×22,5')
  await undoButton(page).click()
  await expect(edited.locator('.day__name')).toHaveText('Supino reto')
  await edit()
  await expect(edited.locator('.day__name')).toHaveText('Supino com halteres')

  await openTab(page, 'Treino')
  await goOnline(context)
  await waitForSync(page)
  const [changed] = await serverWorkouts(page, editedDay, editedDay)
  const [unchanged] = await serverWorkouts(page, otherDay, otherDay)
  expect(changed.exercises[0].name).toBe('Supino com halteres')
  expect(changed.exercises[0].sets).toEqual(unchanged.exercises[0].sets)
  expect(unchanged.exercises[0].name).toBe('Supino reto')
})
