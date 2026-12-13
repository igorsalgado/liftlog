import { expect, test } from '@playwright/test'
import { login, openTab, pageToday, seedWorkouts, serverExport, uniqueEmail, waitForSync } from './helpers'

test('30 and 90 days export includes the matching history on mobile and matches the API', async ({ page }) => {
  await login(page, uniqueEmail('export-periods'))
  await seedWorkouts(page, [
    { daysAgo: 29, exercises: [{ name: 'Supino reto', category: 'peito', sets: [[8, 40]] }] },
    { daysAgo: 89, exercises: [{ name: 'Remada', category: 'costas', sets: [[8, 35]] }] },
    { daysAgo: 90, exercises: [{ name: 'Rosca direta', category: 'biceps', sets: [[8, 25]] }] },
  ])
  await waitForSync(page)
  const today = await pageToday(page)
  await openTab(page, 'Exportar')
  const preview = page.getByTestId('export-preview')
  await page.getByRole('radio', { name: '30 dias' }).click()
  await expect(preview).toContainText('Supino reto')
  await expect(preview).not.toContainText('Remada')
  expect(await preview.textContent()).toBe(await serverExport(page, 30, today))
  await page.getByRole('radio', { name: '90 dias' }).click()
  await expect(preview).toContainText('Remada')
  await expect(preview).not.toContainText('Rosca direta')
  expect(await preview.textContent()).toBe(await serverExport(page, 90, today))
})
