import { expect, test } from '@playwright/test'
import {
  dateDaysAgo,
  dayMonth,
  flash,
  goOffline,
  goOnline,
  login,
  outboxCount,
  registerSet,
  seedWorkouts,
  syncChip,
  treinoItem,
  uniqueEmail,
  undoButton,
  waitForSync,
  warmUp,
} from './helpers'

// B-45 (a): repeat the last workout as today's plan, offline, with Desfazer.
test('repeats the last workout offline, undoes it, picks another one and registers', async ({
  page,
  context,
}) => {
  await login(page, uniqueEmail('repeat'))
  await seedWorkouts(page, [
    {
      daysAgo: 1,
      exercises: [
        { name: 'Puxada alta', category: 'costas', sets: [[10, 40], [10, 40]] },
        { name: 'Remada curvada', category: 'costas', sets: [[10, 30]] },
      ],
    },
    {
      daysAgo: 3,
      exercises: [
        { name: 'Supino reto', category: 'peito', sets: [[10, 50]] },
        { name: 'Crucifixo', category: 'peito', sets: [[12, 14]] },
        { name: 'Desenvolvimento', category: 'ombro', sets: [[10, 20]] },
      ],
    },
  ])
  const yesterday = dayMonth(await dateDaysAgo(page, 1))
  const threeDaysAgo = dayMonth(await dateDaysAgo(page, 3))
  await page.reload()
  await waitForSync(page)
  await warmUp(page)
  await goOffline(context, page)

  // Empty day: the most recent workout is offered, labelled with what will be copied.
  const repeat = page.getByRole('button', { name: new RegExp(`^Repetir treino de ${yesterday}`) })
  await expect(repeat).toContainText('Treino de costas · 2 exercícios')
  await expect(page.getByRole('button', { name: 'Outros treinos' })).toBeVisible()

  // One tap: both exercises enter the plan in the source order; the first one opens.
  await repeat.click()
  await expect(flash(page)).toContainText('2 exercícios adicionados ao plano.')
  const list = page.getByRole('list', { name: 'Exercícios de hoje' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list.getByRole('listitem').nth(0)).toContainText('Puxada alta')
  await expect(list.getByRole('listitem').nth(1)).toContainText('Remada curvada')
  await expect(treinoItem(page, 'Puxada alta')).toContainText('Sem séries ainda')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Treino de costas')
  // Set 1 is pre-filled from the source workout.
  await expect(treinoItem(page, 'Puxada alta').getByLabel('Kg da série 1')).toHaveValue('40')
  await expect(treinoItem(page, 'Puxada alta')).toContainText(`Do treino de ${yesterday}`)
  // The plan is local: nothing pending.
  expect(await outboxCount(page)).toBe(0)
  await expect(syncChip(page)).toHaveText('Offline')

  // Desfazer empties the plan and brings the empty state back.
  await undoButton(page).click()
  await expect(list).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Exercício atual' })).toBeVisible()
  await expect(repeat).toBeVisible()

  // "Outros treinos" lists both workouts; picking the older one copies it.
  await page.getByRole('button', { name: 'Outros treinos' }).click()
  const picker = page.getByRole('group', { name: 'Outros treinos' })
  await expect(picker.getByRole('button')).toHaveCount(3) // two workouts + Fechar
  await expect(picker).toContainText('Treino de peito e ombro')
  await expect(picker).toContainText(`${threeDaysAgo} · 3 ex.`)
  await picker.getByRole('button', { name: /Treino de peito e ombro/ }).click()
  await expect(flash(page)).toContainText('3 exercícios adicionados ao plano.')
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Treino de peito e ombro')

  // Register against the plan; the title keeps counting only what really has sets.
  await registerSet(page, 'Supino reto', { reps: 10, kg: 50 })
  await expect(flash(page)).toContainText('Série 1 registrada.')
  await expect(treinoItem(page, 'Supino reto')).toContainText('10×50')
  await expect.poll(() => outboxCount(page)).toBeGreaterThan(0)

  // Back online: only the real set (plus its exercise and workout rows) goes up.
  await goOnline(context)
  await waitForSync(page)
})

// US-1.2: exercises already in the day are skipped.
test('repeat skips exercises that are already in today\'s workout', async ({ page }) => {
  await login(page, uniqueEmail('repeat-dup'))
  await seedWorkouts(page, [
    {
      daysAgo: 2,
      exercises: [
        { name: 'Supino reto', category: 'peito', sets: [[10, 50]] },
        { name: 'Crucifixo', category: 'peito', sets: [[12, 14]] },
      ],
    },
  ])
  await page.reload()
  await page.getByRole('button', { name: 'Planejar treino' }).click()
  const planner = page.getByRole('form', { name: 'Adicionar exercícios' })
  await planner.getByRole('combobox', { name: 'Exercício' }).fill('Crucifixo')
  await planner.getByRole('combobox', { name: 'Exercício' }).press('Enter')
  await expect(planner.getByRole('combobox', { name: 'Exercício' })).toHaveValue('')
  await page.getByRole('button', { name: /^Trazer do último treino/ }).click()
  await expect(flash(page)).toContainText('1 exercício adicionado. 1 já estava no treino.')
  await expect(page.getByRole('list', { name: 'Exercícios de hoje' }).getByRole('listitem')).toHaveCount(2)
})
