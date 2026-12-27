import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { MOBILE } from './device'
import { login, uniqueEmail, waitForSync } from './helpers'

// A long suggestion for a day that is already taken: the confirmation used to open below the fold.
test('discards a suggestion through a pop-up that is always on screen', async ({ page }) => {
  await login(page, uniqueEmail('discard'))
  await waitForSync(page)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: MOBILE.timezoneId })
  const base = {
    source: 'ai', schema_version: 1, workout_id: null,
    created_at: new Date().toISOString(), completed_at: null, revision: 1,
  }
  const planned = {
    ...base, id: randomUUID(), status: 'planned', suggested_date: today, planned_date: today,
    payload: { name: 'Pernas', exercises: [{ name: 'Leg press', category: 'quadriceps' }] },
  }
  const draft = {
    ...base, id: randomUUID(), status: 'draft', suggested_date: today, planned_date: null,
    payload: {
      name: 'Peito da IA',
      note: 'Cargas do último treino. '.repeat(12),
      exercises: Array.from({ length: 8 }, (_, i) => ({
        name: `Supino ${i + 1}`, category: 'peito', target: { sets: 3, reps_min: 8, reps_max: 12, weight_kg: 30 },
      })),
    },
  }
  let discards = 0
  await page.route('**/api/v1/workout-plans', (route) => route.fulfill({ json: [planned, draft] }))
  await page.route('**/api/v1/workout-plans/*/discard', async (route) => {
    discards++
    await route.fulfill({ json: { ...draft, status: 'discarded', revision: 2 } })
  })
  await page.reload()

  await page.getByText('Sugestões e agendados').click()
  const row = page.getByRole('button', { name: /Peito da IA/ })
  await row.click()
  const review = page.getByRole('dialog', { name: 'Revisar treino' })
  await expect(review.getByText('Esse dia já tem um treino planejado ou concluído.')).toBeVisible()
  await expect(review.getByText('Mais', { exact: true })).toHaveCount(0)

  // One action on each edge of the same line.
  const adjust = review.getByRole('button', { name: 'Ajustar treino' })
  const ask = review.getByRole('button', { name: 'Descartar', exact: true })
  await ask.scrollIntoViewIfNeeded()
  const list = (await review.getByRole('list', { name: 'Exercícios da sugestão' }).boundingBox())!
  const left = (await adjust.boundingBox())!
  const right = (await ask.boundingBox())!
  expect(Math.abs(left.x - list.x)).toBeLessThan(2)
  expect(Math.abs(right.x + right.width - list.x - list.width)).toBeLessThan(2)
  expect(Math.abs(left.y - right.y)).toBeLessThan(2)

  const popup = page.getByRole('dialog', { name: 'Descartar este treino?' })
  await ask.click()
  await expect(popup).toBeInViewport({ ratio: 1 })
  await popup.getByRole('button', { name: 'Voltar' }).click()
  await expect(popup).toBeHidden()
  await expect(review).toBeVisible()
  expect(discards).toBe(0)

  await ask.click()
  await popup.getByRole('button', { name: 'Descartar', exact: true }).click()
  await expect(review).toBeHidden()
  await expect(row).toHaveCount(0)
  expect(discards).toBe(1)
})
