import { expect, test } from '@playwright/test'
import {
  flash,
  goOffline,
  goOnline,
  login,
  openTab,
  outboxCount,
  pageToday,
  planExercises,
  registerSet,
  seedWorkouts,
  storedRows,
  serverExport,
  serverWorkouts,
  syncChip,
  treinoItem,
  uniqueEmail,
  waitForSync,
  warmUp,
} from './helpers'

// B-34 (ADR-12, US-6 and US-7): the day plan is local and never reaches export, history, RP,
// the stored workout or the server.
test('an offline plan does not change export, history, PR or the stored workout', async ({
  page,
  context,
}) => {
  await login(page, uniqueEmail('plan'))
  const today = await pageToday(page)

  // Baseline: a past Supino reto (PR 40 kg), already synced.
  await seedWorkouts(page, [
    { daysAgo: 3, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[10, 40]] }] },
  ])
  await page.reload()
  await waitForSync(page)
  await warmUp(page) // a reload drops the lazily loaded screens, which offline cannot fetch

  await goOffline(context, page)

  // Plan four exercises, reorder and remove one: nothing here may touch the outbox.
  await planExercises(page, [
    { name: 'Supino reto', category: 'peito' },
    { name: 'Remada curvada', category: 'costas' },
    { name: 'Agachamento livre', category: 'quadriceps' },
    { name: 'Rosca direta', category: 'biceps' },
  ])
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Treino de peito, costas, quadríceps e bíceps',
  )
  await page.getByRole('button', { name: 'Organizar' }).click()
  await page.getByRole('button', { name: 'Mover Agachamento livre para cima' }).click()
  await page.getByRole('button', { name: 'Remover Rosca direta do plano' }).click()
  await expect(flash(page)).toContainText('Rosca direta removido do plano.')
  await page.getByRole('button', { name: 'Concluir' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Treino de peito, quadríceps e costas',
  )
  expect(await outboxCount(page)).toBe(0)
  await expect(syncChip(page)).toHaveText('Offline')

  // Only planned items: no workout for today anywhere.
  await openTab(page, 'Exportar')
  await expect(page.getByTestId('export-preview')).toContainText('treinos: 0')
  await expect(page.getByTestId('export-preview')).toContainText('_Nenhum treino registrado._')
  await expect(page.getByTestId('export-preview')).not.toContainText('Remada')
  await openTab(page, 'Histórico')
  await expect(page.getByRole('button', { name: /exercício/ })).toHaveCount(1) // the past day only
  await expect(page.getByText('Remada curvada')).toHaveCount(0)
  await openTab(page, 'RP')
  await expect(page.getByText('Remada curvada')).toHaveCount(0)
  await expect(page.getByText('Agachamento livre')).toHaveCount(0)
  await openTab(page, 'Treino')

  // The first real set turns one planned item into a workout; the others stay out.
  await registerSet(page, 'Supino reto', { reps: 10, kg: 45 })
  await expect(flash(page)).toContainText('Novo RP!')
  await expect(treinoItem(page, 'Remada curvada')).toContainText('Sem séries ainda')

  await openTab(page, 'Exportar')
  const preview = page.getByTestId('export-preview')
  await expect(preview).toContainText('treinos: 1')
  await expect(preview).toContainText('categorias: [peito]')
  await expect(preview).toContainText('# Treino de peito —')
  await expect(preview).toContainText('| Peito | Supino reto | 10×45 | 45 |')
  await expect(preview).toContainText('**RP:** Supino reto 45 kg × 10')
  await expect(preview).not.toContainText('Remada')
  await expect(preview).not.toContainText('Agachamento')
  const localExport = await preview.innerText()

  await openTab(page, 'Histórico')
  await page.getByRole('button', { name: /^Treino de peito\s/ }).first().click()
  await expect(page.getByText('10×45', { exact: true })).toBeVisible()
  await expect(page.locator('.day__subtitle').first()).toHaveText(/ · 1 exercício · 1 série$/)

  await openTab(page, 'RP')
  const peito = page.getByRole('region', { name: 'Peito' })
  await expect(peito).toContainText('Supino reto')
  await expect(peito).toContainText('45 kg')
  await expect(page.getByRole('region', { name: 'Costas' })).toContainText('Nenhum registro ainda')
  await expect(page.getByRole('region', { name: 'Quadríceps' })).toContainText('Nenhum registro ainda')

  // Stored rows: no planned exercise became an exercise, set or workout title.
  const stored = await storedRows(page)
  expect(stored.exercises).toEqual(['Supino reto'])
  expect(JSON.stringify(stored.workouts)).not.toMatch(/Remada|Agachamento|costas|quadriceps/i)
  expect(stored.planned).toBe(2)

  // Online: the server only ever hears about Supino reto and its single set.
  await openTab(page, 'Treino')
  await goOnline(context)
  await waitForSync(page)
  const onServer = await serverWorkouts(page, today, today)
  expect(onServer).toHaveLength(1)
  expect(onServer[0].title).toBe('Treino de peito')
  expect(onServer[0].exercises.map((e) => e.name)).toEqual(['Supino reto'])
  const exercises = await page.request.get('/api/v1/exercises', { params: { today } })
  const names = ((await exercises.json()) as Array<{ name: string }>).map((e) => e.name)
  expect(names).toEqual(['Supino reto'])
  expect(await serverExport(page, 1, today)).toBe(localExport.trimEnd() + '\n')

  // Reopening the app keeps the plan.
  await page.reload()
  await expect(treinoItem(page, 'Agachamento livre')).toContainText('Sem séries ainda')
  await expect(treinoItem(page, 'Remada curvada')).toContainText('Sem séries ainda')
})
