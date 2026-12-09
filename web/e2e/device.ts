/** Mobile profile shared by the config and by tests that open a second device. */
export const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
  locale: 'pt-BR',
  // The app reasons in the device's local calendar day; a fixed zone keeps runs reproducible.
  timezoneId: 'America/Sao_Paulo',
  // The Vite dev server has no service worker; blocking keeps the pages free of any caching.
  serviceWorkers: 'block',
} as const
