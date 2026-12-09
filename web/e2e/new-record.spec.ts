import { expect, test } from '@playwright/test'
import {
  flash,
  goOffline,
  goOnline,
  login,
  openTab,
  planExercises,
  registerSet,
  saveCard,
  seedWorkouts,
  treinoItem,
  uniqueEmail,
  undoButton,
  waitForSync,
  warmUp,
} from './helpers'

// B-45 (b): the "Novo RP!" flash on both paths (set by set and card OK), with the category %.
test('flashes Novo RP! with the category progress, and stays quiet on ties', async ({
  page,
  context,
}) => {
  await login(page, uniqueEmail('rp'))
  await seedWorkouts(page, [
    { daysAgo: 10, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[10, 50]] }] },
    { daysAgo: 5, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[10, 60]] }] },
    { daysAgo: 14, exercises: [{ name: 'Agachamento livre', category: 'quadriceps', sets: [[10, 70]] }] },
    { daysAgo: 7, exercises: [{ name: 'Agachamento livre', category: 'quadriceps', sets: [[10, 80]] }] },
    { daysAgo: 3, exercises: [{ name: 'Rosca direta', category: 'biceps', sets: [[10, 20]] }] },
  ])
  await page.reload()
  await waitForSync(page)
  await warmUp(page)
  await goOffline(context, page)

  await planExercises(page, [
    { name: 'Supino reto', category: 'peito' },
    { name: 'Rosca direta', category: 'biceps' },
  ])

  // Path 1, set by set: 66 kg beats the previous best of 60 kg.
  await registerSet(page, 'Supino reto', { reps: 10, kg: 66 })
  const record = flash(page)
  await expect(record).toContainText('Novo RP! · Peito +27,8% no período (90 dias)')
  await expect(record).toContainText('Supino reto 66 kg (antes 60 kg)')
  await expect(record).toHaveAttribute('role', 'status')

  // Desfazer removes the set, and registering it again announces it again.
  await undoButton(page).click()
  await expect(treinoItem(page, 'Supino reto')).toContainText('Sem séries ainda')
  await registerSet(page, 'Supino reto', { reps: 10, kg: 66 })
  await expect(flash(page)).toContainText('Novo RP! · Peito +27,8% no período (90 dias)')

  // Tie with the record set today: no flash of the record kind.
  await registerSet(page, 'Supino reto', { reps: 10, kg: 66 })
  await expect(flash(page)).toContainText('Série 2 registrada.')
  await expect(flash(page)).not.toContainText('Novo RP!')

  // Tie with a past record (even with more reps): no flash either.
  await registerSet(page, 'Rosca direta', { reps: 12, kg: 20 })
  await expect(flash(page)).toContainText('Série 1 registrada.')
  await expect(flash(page)).not.toContainText('Novo RP!')

  // Path 2, the card: 90 kg beats 80 kg.
  await page.getByRole('button', { name: '+ Exercício' }).click()
  await saveCard(page, { name: 'Agachamento livre', category: 'quadriceps', sets: [[10, 90]] })
  await expect(flash(page)).toContainText('Novo RP! · Quadríceps +25,1% no período (90 dias)')
  await expect(flash(page)).toContainText('Agachamento livre 90 kg (antes 80 kg)')

  // Reopening the card and saving without changes does not announce it again.
  await page.getByRole('button', { name: 'Editar Agachamento livre' }).click()
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(flash(page)).toContainText('Exercício atualizado')
  await expect(flash(page)).not.toContainText('Novo RP!')

  // The percentage in the flash is the one the Desempenho screen shows (same function).
  await openTab(page, 'RP')
  const ranking = page.getByRole('list', { name: 'Progressão por categoria' })
  await expect(ranking.getByRole('listitem').filter({ hasText: 'Peito' })).toContainText('+27,8%')
  await expect(ranking.getByRole('listitem').filter({ hasText: 'Quadríceps' })).toContainText('+25,1%')

  await openTab(page, 'Treino')
  await goOnline(context)
  await waitForSync(page)
})

test('a first-ever exercise and 0 kg sets never announce a record', async ({ page }) => {
  await login(page, uniqueEmail('rp-first'))
  await planExercises(page, [{ name: 'Barra fixa', category: 'costas' }])
  await registerSet(page, 'Barra fixa', { reps: 8, kg: 0 })
  await expect(flash(page)).toContainText('Série 1 registrada.')
  await registerSet(page, 'Barra fixa', { reps: 8, kg: 5 })
  await expect(flash(page)).not.toContainText('Novo RP!')
})
