import { chromium, type FullConfig } from '@playwright/test'
import { MOBILE } from './device'

/**
 * Warms the Vite dev server before the tests start. The first requests make Vite discover and
 * pre-bundle dependencies and may reload the page once ("optimized dependencies changed"); doing
 * it here, signed in so that every lazy screen is requested, keeps that away from the tests.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0].use.baseURL ?? 'http://localhost:5173'

  const health = await fetch(`${baseURL}/api/v1/health`)
  if (!health.ok) throw new Error(`API unhealthy through the Vite proxy: ${health.status}`)

  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ ...MOBILE, baseURL })
    const page = await context.newPage()
    await page.goto('/login?dev', { waitUntil: 'networkidle' })
    await page.getByLabel('E-mail').fill('e2e-warmup@example.com')
    await page.getByRole('button', { name: 'Entrar (desenvolvimento)' }).click()
    await page.getByRole('tablist', { name: 'Navegação principal' }).waitFor()
    for (const tab of ['Histórico', 'RP', 'Exportar', 'Perfil', 'Treino']) {
      await page.getByRole('tab', { name: tab, exact: true }).click()
      await page.waitForLoadState('networkidle')
    }
    await context.close()
  } finally {
    await browser.close()
  }
}
