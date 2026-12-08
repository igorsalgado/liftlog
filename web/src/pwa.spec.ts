import { describe, expect, it } from 'vitest'
import { pwaOptions } from './pwa'

describe('pwaOptions', () => {
  it('never caches /api', () => {
    const workbox = pwaOptions('LiftLog').workbox!
    expect(workbox.navigateFallbackDenylist?.some((re) => re.test('/api/v1/sync'))).toBe(true)
    for (const page of ['/privacidade', '/termos']) {
      expect(workbox.navigateFallbackDenylist?.some((re) => re.test(page))).toBe(true)
    }

    const url = new URL('https://app.test/api/v1/workouts')
    for (const rule of workbox.runtimeCaching ?? []) {
      const pattern = rule.urlPattern
      if (typeof pattern === 'function') {
        const request = { destination: 'font', url: url.href } as Request
        expect(pattern({ request, url, event: {} as never, sameOrigin: true })).toBe(false)
      } else {
        expect(pattern instanceof RegExp ? pattern.test(url.href) : pattern.includes('/api')).toBe(false)
      }
    }
  })
})
