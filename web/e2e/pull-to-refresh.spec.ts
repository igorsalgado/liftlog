import { randomUUID } from 'node:crypto'
import { expect, test, type CDPSession } from '@playwright/test'
import { flash, goOffline, login, uniqueEmail, waitForSync } from './helpers'

async function swipeDown(touch: CDPSession, distance: number) {
  const x = 180
  const y = 36
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (const offset of [distance / 2, distance]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + offset }] })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('pulls new workout suggestions at the top and keeps an unsaved exercise on screen', async ({ page, context }) => {
  await login(page, uniqueEmail('refresh'))
  await waitForSync(page)
  const exercise = page.getByRole('combobox', { name: 'Exercício' })
  await exercise.fill('Remada unilateral')
  await exercise.blur()
  await page.evaluate(() => window.scrollTo(0, 0))

  let planRequests = 0
  await page.route('**/api/v1/workout-plans', async (route) => {
    planRequests++
    await route.fulfill({ json: [{
      id: randomUUID(),
      status: 'draft',
      source: 'ai',
      schema_version: 1,
      payload: { name: 'Treino novo da IA', exercises: [{ name: 'Puxada aberta', category: 'costas' }] },
      suggested_date: null,
      planned_date: null,
      workout_id: null,
      created_at: new Date().toISOString(),
      completed_at: null,
      revision: 1,
    }] })
  })

  const touch = await context.newCDPSession(page)
  await swipeDown(touch, 30)
  await expect(page.locator('.van-pull-refresh__track')).toHaveCSS('transform', 'none')
  expect(planRequests).toBe(0)

  const sync = page.waitForResponse((response) => response.url().endsWith('/api/v1/sync') && response.ok())
  await swipeDown(touch, 125)
  await sync
  await expect(page.getByRole('heading', { name: 'Treino novo da IA' })).toBeVisible()
  await expect(exercise).toHaveValue('Remada unilateral')
  expect(planRequests).toBe(1)

  await goOffline(context, page)
  await swipeDown(touch, 125)
  await expect(flash(page)).toContainText('Sem conexão para atualizar.')
  await expect(exercise).toHaveValue('Remada unilateral')
  expect(planRequests).toBe(1)
})
