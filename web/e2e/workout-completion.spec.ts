import { createHash } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  goOffline, goOnline, login, pageToday, planExercises, registerSet, saveCard,
  serverWorkouts, treinoItem, uniqueEmail, waitForSync,
} from './helpers'

const oauthPath = '/api/v1/mcp/oauth'
const resource = 'https://api-e2e:8000/api/v1/mcp'
const callback = 'https://claude.ai/api/mcp/auth_callback'
const csrf = { 'X-Requested-With': 'treino' }

async function sendSuggestion(page: Page, today: string) {
  const registration = await page.request.post(`${oauthPath}/register`, {
    data: { redirect_uris: [callback], token_endpoint_auth_method: 'none', client_name: 'Agente de teste' },
  })
  expect(registration.status()).toBe(201)
  const { client_id } = await registration.json()
  const verifier = 'e2e-verifier-with-more-than-forty-three-characters'
  const authorization = await page.request.get(`${oauthPath}/authorize`, {
    params: {
      client_id, redirect_uri: callback, resource, response_type: 'code',
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      scope: 'workouts:read workout_drafts:write',
    },
    maxRedirects: 0,
  })
  expect(authorization.status()).toBe(302)
  const location = new URL(authorization.headers().location)
  await page.route(callback + '**', async (route) => route.fulfill({ body: 'Conector autorizado' }))
  await page.goto(location.pathname + location.search)
  await expect(page.getByRole('heading', { name: 'Integrações' })).toBeVisible()
  const allow = page.getByRole('checkbox', { name: /envie rascunhos/ })
  await expect(allow).not.toBeChecked()
  await allow.check()
  await page.getByRole('button', { name: 'Autorizar acesso' }).click()
  await page.waitForURL(callback + '**')
  const tokens = await page.request.post(`${oauthPath}/token`, {
    form: {
      grant_type: 'authorization_code', client_id, redirect_uri: callback, resource,
      code_verifier: verifier, code: new URL(page.url()).searchParams.get('code')!,
    },
  })
  expect(tokens.status()).toBe(200)
  const { access_token } = await tokens.json()
  const draft = await page.request.post('/api/v1/mcp', {
    headers: { Authorization: `Bearer ${access_token}`, Accept: 'application/json, text/event-stream' },
    data: {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'create_workout_draft',
        arguments: {
          schema_version: 1, idempotency_key: 'peito-triceps', name: 'Peito e tríceps', suggested_date: today,
          exercises: [
            { name: 'Supino reto', category: 'peito', target: { sets: 3, reps_min: 8, reps_max: 10, weight_kg: 60 } },
            { name: 'Tríceps na polia', category: 'triceps' },
          ],
        },
      },
    },
  })
  expect(draft.status()).toBe(200)
  const { result } = await draft.json()
  expect(result.structuredContent.status).toBe('draft')
  return result.structuredContent.draft_id as string
}

test('manual workout can be completed below the existing actions while offline', async ({ context, page }) => {
  await login(page, uniqueEmail('manual-completion'))
  const finish = page.getByRole('button', { name: 'Concluir treino', exact: true })
  await expect(finish).toBeDisabled()
  await goOffline(context, page)
  await saveCard(page, { name: 'Agachamento livre', category: 'quadriceps', sets: [[8, 40]] })
  const plan = page.getByRole('button', { name: 'Planejar mais', exact: true })
  await expect(plan).toBeVisible()
  await expect(finish).toBeEnabled()
  const planBox = await plan.boundingBox()
  const finishBox = await finish.boundingBox()
  expect(finishBox!.y).toBeGreaterThanOrEqual(planBox!.y + planBox!.height)
  await finish.click()
  await expect(page.getByText('Concluído neste aparelho · Sincronização pendente')).toBeVisible()
  await goOnline(context)
  await expect(page.getByText('Treino concluído', { exact: true })).toBeVisible()
  const today = await pageToday(page)
  const [workout] = await serverWorkouts(page, today, today)
  const persisted = await page.request.get(`/api/v1/workouts/${workout.id}/completion`)
  expect((await persisted.json()).completed_at).toBeTruthy()
  await page.reload()
  await expect(page.getByText('Treino concluído', { exact: true })).toBeVisible()
})

test('MCP proposal is reviewed and completed offline with actual sets', async ({ context, page }) => {
  await login(page, uniqueEmail('ai-completion'))
  const today = await pageToday(page)
  await planExercises(page, [{ name: 'Rosca direta', category: 'biceps' }])
  const id = await sendSuggestion(page, today)

  await page.goto('/')
  await page.getByText('Sugestões e agendados').click()
  await page.getByRole('button', { name: /Peito e tríceps/ }).click()
  const review = page.getByRole('dialog', { name: 'Revisar treino' })
  await expect(review.getByLabel('Nome do treino')).toHaveCount(0)
  await expect(review.getByRole('button', { name: 'Adicionar ao treino de hoje' })).toBeVisible()
  await review.getByRole('button', { name: 'Ajustar treino' }).click()
  await review.getByLabel('Nome do treino').fill('Peito com foco em técnica')
  await review.getByText('Supino reto', { exact: true }).click()
  await review.getByLabel('Carga (kg)').fill('62,5')
  await review.getByRole('button', { name: 'Ver resumo' }).click()
  await expect(review.getByText('3 × 8–10 reps · 62,5 kg')).toBeVisible()
  await review.getByRole('button', { name: 'Adicionar ao treino de hoje' }).click()
  await expect(page.getByRole('heading', { name: 'Peito com foco em técnica' })).toBeVisible()
  await expect(treinoItem(page, 'Supino reto')).toContainText('0 de 3 séries · Meta 8–10 reps · 62,5 kg')
  const details = page.getByText('Detalhes do plano', { exact: true })
  const organize = page.getByRole('button', { name: 'Organizar', exact: true })
  await expect(details).toBeVisible()
  await expect(organize).toBeVisible()
  const detailBox = await details.boundingBox()
  const organizeBox = await organize.boundingBox()
  expect(Math.abs(detailBox!.y - organizeBox!.y)).toBeLessThan(2)
  expect(organizeBox!.x).toBeGreaterThanOrEqual(detailBox!.x + detailBox!.width)
  const list = await page.getByRole('list', { name: 'Exercícios de hoje' }).boundingBox()
  expect(list!.y - (organizeBox!.y + organizeBox!.height)).toBeLessThanOrEqual(16)
  await details.click()
  await expect(page.getByRole('button', { name: 'Cancelar plano' })).toBeVisible()
  await details.click()
  await organize.click()
  await expect(page.getByRole('button', { name: 'Mover Supino reto para cima' })).toBeVisible()
  await page.getByRole('button', { name: 'Concluir', exact: true }).click()
  await expect(organize).toBeVisible()
  expect(await serverWorkouts(page, today, today)).toHaveLength(0)

  await page.reload()
  await expect(treinoItem(page, 'Supino reto')).toHaveCount(1)
  await goOffline(context, page)
  const supino = treinoItem(page, 'Supino reto')
  await supino.locator('.item__toggle').click()
  await supino.getByRole('button', { name: 'Usar carga sugerida' }).click()
  await expect(supino.getByLabel('Kg da série 1')).toHaveValue('62,5')
  await registerSet(page, 'Supino reto', { reps: 8, kg: 55 })
  await expect(treinoItem(page, 'Supino reto')).toContainText('8×55')
  await expect(treinoItem(page, 'Supino reto')).toContainText('1 de 3 séries')
  await page.getByRole('button', { name: 'Concluir treino', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Concluir treino?' })
  await expect(confirm).toContainText('1 de 2')
  await confirm.getByRole('button', { name: 'Concluir treino', exact: true }).click()
  await expect(page.getByText('Concluído neste aparelho · Sincronização pendente').first()).toBeVisible()
  await goOnline(context)
  await waitForSync(page)
  await expect(page.getByText('Treino concluído', { exact: true })).toBeVisible()
  await expect(treinoItem(page, 'Rosca direta')).toBeVisible()
  await expect(treinoItem(page, 'Tríceps na polia')).toHaveCount(0)
  const [workout] = await serverWorkouts(page, today, today)
  expect(workout.exercises[0].sets).toEqual([{ set_number: 1, reps: 8, weight_kg: 55 }])
  const completed = await page.request.get(`/api/v1/workout-plans/${id}`, { headers: csrf })
  expect((await completed.json()).status).toBe('completed')
})
