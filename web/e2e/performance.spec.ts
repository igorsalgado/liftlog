import { expect, test, type Page } from '@playwright/test'
import {
  flash,
  goOffline,
  login,
  openTab,
  planExercises,
  registerSet,
  seedWorkouts,
  uniqueEmail,
  waitForSync,
  warmUp,
} from './helpers'

const ranking = (page: Page) =>
  page.getByRole('list', { name: 'Progressão por categoria' }).getByRole('listitem')

// B-45 (c): the Desempenho ranking on the RP screen and its period chips (owner's example).
test('ranks categories by progress and the period chips change the ranking', async ({
  page,
  context,
}) => {
  await login(page, uniqueEmail('perf'))
  await seedWorkouts(page, [
    {
      daysAgo: 45,
      exercises: [
        { name: 'Agachamento livre', category: 'quadriceps', sets: [[5, 100]] },
        { name: 'Leg press', category: 'quadriceps', sets: [[10, 200]] },
        { name: 'Supino reto', category: 'peito', sets: [[10, 60]] },
        { name: 'Crucifixo', category: 'peito', sets: [[12, 14]] },
      ],
    },
    {
      daysAgo: 10,
      exercises: [
        { name: 'Agachamento livre', category: 'quadriceps', sets: [[5, 105]] },
        { name: 'Leg press', category: 'quadriceps', sets: [[12, 200]] },
        { name: 'Supino reto', category: 'peito', sets: [[10, 62]] },
        { name: 'Crucifixo', category: 'peito', sets: [[12, 14]] },
      ],
    },
    // Older than 90 days: only the "Tudo" chip sees it.
    { daysAgo: 120, exercises: [{ name: 'Desenvolvimento', category: 'ombro', sets: [[10, 20]] }] },
    { daysAgo: 100, exercises: [{ name: 'Desenvolvimento', category: 'ombro', sets: [[10, 24]] }] },
  ])
  await page.reload()
  await waitForSync(page)
  await warmUp(page)
  await goOffline(context, page)

  await openTab(page, 'RP')
  await expect(page.getByRole('heading', { level: 2, name: 'Desempenho' })).toBeVisible()
  await expect(page.getByText('Progressão de força por categoria')).toBeVisible()
  await expect(page.getByRole('radio', { name: '90 dias' })).toBeChecked()

  // Default 90 days: Quadríceps +4,9% above Peito +2,6%; the rest has no data, at the end.
  await expect(ranking(page)).toHaveCount(9)
  await expect(ranking(page).nth(0)).toContainText('1º Quadríceps: +4,9%, 2 exercícios')
  await expect(ranking(page).nth(1)).toContainText('2º Peito: +2,6%, 2 exercícios')
  await expect(ranking(page).nth(2)).toContainText('sem dados no período')
  await expect(ranking(page).last()).toContainText('sem dados no período')

  // Help and table are disclosure widgets.
  const help = page.getByRole('button', { name: 'Como é calculado' })
  await expect(help).toHaveAttribute('aria-expanded', 'false')
  await help.click()
  await expect(help).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('comparamos sua melhor força estimada (1RM)')).toBeVisible()
  await page.getByRole('button', { name: 'Ver em tabela' }).click()
  const table = page.getByRole('table', { name: 'Progressão por categoria em 90 dias' })
  await expect(table.getByRole('row', { name: /Quadríceps/ })).toContainText('+4,9%')
  await expect(table.getByRole('row', { name: /Peito/ })).toContainText('+2,6%')

  // 30 days: each exercise has a single session in the window, so there is nothing to compare.
  await page.getByRole('radio', { name: '30 dias' }).click()
  await expect(page.getByRole('radio', { name: '30 dias' })).toBeChecked()
  await expect(page.getByText('Sem dados em 30 dias.')).toBeVisible()
  await expect(ranking(page)).toHaveCount(0)

  // "Ver tudo" jumps to Tudo, where the old Ombro progress (+18,2%) leads.
  await page.getByRole('button', { name: 'Ver tudo' }).click()
  await expect(page.getByRole('radio', { name: 'Tudo' })).toBeChecked()
  await expect(ranking(page).nth(0)).toContainText('1º Ombro: +18,2%, 1 exercício')
  await expect(ranking(page).nth(1)).toContainText('2º Quadríceps: +4,9%')
  await expect(ranking(page).nth(2)).toContainText('3º Peito: +2,6%')

  // Back to 90 days: Ombro drops out again.
  await page.getByRole('radio', { name: '90 dias' }).click()
  await expect(ranking(page).nth(0)).toContainText('1º Quadríceps')
})

test('Desempenho follows a new set and an edit in the history', async ({ page, context }) => {
  await login(page, uniqueEmail('perf-live'))
  await seedWorkouts(page, [
    { daysAgo: 20, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[10, 60]] }] },
    { daysAgo: 10, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[10, 62]] }] },
  ])
  await page.reload()
  await waitForSync(page)
  await warmUp(page)
  await goOffline(context, page)

  const peito = () => ranking(page).filter({ hasText: 'Peito' })
  await openTab(page, 'RP')
  await expect(peito()).toContainText('+3,3%')

  // Register today: 66 kg x 10 raises the last session.
  await openTab(page, 'Treino')
  await planExercises(page, [{ name: 'Supino reto', category: 'peito' }])
  await registerSet(page, 'Supino reto', { reps: 10, kg: 66 })
  await expect(flash(page)).toContainText('Novo RP! · Peito +9,5% no período (90 dias)')
  await openTab(page, 'RP')
  await expect(peito()).toContainText('+9,5%')

  // Edit today's set in the history: 63 kg lowers it again.
  await openTab(page, 'Histórico')
  await page.locator('.day__head').first().click()
  await page.getByRole('button', { name: 'Editar séries de Supino reto' }).click()
  await page.getByLabel('Carga da série 1 em kg').fill('63')
  await page.getByRole('button', { name: 'Salvar' }).click()
  await expect(flash(page)).toContainText('Séries de Supino reto atualizadas.')
  // Editing never announces a record.
  await expect(flash(page)).not.toContainText('Novo RP!')
  await openTab(page, 'RP')
  await expect(peito()).toContainText('+4,9%')

  // Removing today's only exercise empties the day; the ranking returns to the seeded sessions.
  await openTab(page, 'Histórico')
  await page.locator('.day__head').first().click()
  await page.getByRole('button', { name: 'Editar séries de Supino reto' }).click()
  await page.getByRole('button', { name: 'Apagar exercício deste dia' }).click()
  await expect(page.getByRole('dialog')).toContainText('deixará de aparecer no Histórico')
  await page.getByRole('dialog').getByRole('button', { name: 'Apagar' }).click()
  await openTab(page, 'RP')
  await expect(peito()).toContainText('+3,3%')
})
