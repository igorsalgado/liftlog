import type { VitePWAOptions } from 'vite-plugin-pwa'

// Dark theme tokens (src/styles/tokens.css).
const BACKGROUND = '#0e1013'

const isFontRequest = ({ request, url }: { request: Request; url: URL }): boolean =>
  !url.pathname.startsWith('/api') &&
  (request.destination === 'font' || url.origin === 'https://fonts.googleapis.com')

/**
 * PWA config. Rule 5 (AGENTS.md): the service worker caches only the app shell and fonts;
 * API data lives in Dexie, so nothing under /api is precached, cached at runtime or
 * served by the navigation fallback.
 */
export function pwaOptions(appName: string): Partial<VitePWAOptions> {
  return {
    registerType: 'prompt',
    injectRegister: false,
    includeAssets: ['icon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: appName,
      short_name: appName,
      description: 'Registre seus treinos em poucos toques, mesmo sem internet.',
      lang: 'pt-BR',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: BACKGROUND,
      theme_color: BACKGROUND,
      icons: [
        { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
      navigateFallback: '/index.html',
      // Legal pages are static files (Google OAuth consent links), not SPA routes.
      navigateFallbackDenylist: [/^\/api/, /^\/(privacidade|termos)(\.html)?$/],
      cleanupOutdatedCaches: true,
      runtimeCaching: [
        {
          urlPattern: isFontRequest,
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'fonts',
            expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
          },
        },
      ],
    },
  }
}
