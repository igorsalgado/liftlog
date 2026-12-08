import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import flashSource from '@/components/FlashMessage.vue?raw'
import treinoSource from '@/views/TreinoView.vue?raw'

const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf-8')

// jsdom does not lay anything out, so the 360/390/430 px check is structural: the space under
// the content and the flash position are both derived from the same --tabbar-lift token, and
// nothing on the Treino screen is position: fixed (buttons stay in the page flow).
describe('tab bar lift (B-33)', () => {
  it('defines --tabbar-lift and reserves it under the page content', () => {
    expect(tokens).toMatch(/--tabbar-lift:\s*\d+px/)
    expect(tokens).toMatch(/#app\s*{[^}]*padding-bottom:[^;]*var\(--tabbar-lift/)
  })

  it('places the flash above the raised Treino button', () => {
    expect(flashSource).toMatch(
      /bottom:\s*calc\(var\(--tabbar-height\)\s*\+\s*var\(--tabbar-lift[^)]*\)\s*\+\s*env\(safe-area-inset-bottom\)/,
    )
  })

  it('keeps Treino buttons in the page flow, never fixed over the tab bar', () => {
    expect(treinoSource).not.toMatch(/position:\s*fixed/)
  })
})
