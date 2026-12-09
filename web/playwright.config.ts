import { defineConfig } from '@playwright/test'
import { MOBILE } from './e2e/device'

// Runs in the `e2e` Compose service (docs/TESTING.md): the page is served by `web-e2e`
// (Vite dev server), whose /api proxy points at `api-e2e` with DEV_LOGIN_ENABLED.
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
const ci = Boolean(process.env.CI)

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  // Every test signs in as its own user, so files and tests are independent.
  fullyParallel: true,
  // One worker on purpose: with several users syncing at once the libSQL server timed out a
  // transaction and the api then answered 503 until restarted (see docs/TESTING.md).
  workers: 1,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    ...MOBILE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'mobile-chromium', use: { browserName: 'chromium' } }],
})
