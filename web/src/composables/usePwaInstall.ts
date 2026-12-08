// PWA install state. The `beforeinstallprompt` event fires once and early, so the listener is
// registered from main.ts (`registerPwaInstallListeners`) and the state lives at module level.
import { computed, ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const deferredPrompt = ref<BeforeInstallPromptEvent | null>(null)
const installed = ref(false)
let registered = false

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  return Boolean(window.matchMedia?.('(display-mode: standalone)').matches) || nav.standalone === true
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent ?? ''
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

export function registerPwaInstallListeners(): void {
  if (registered || typeof window === 'undefined') return
  registered = true
  installed.value = isStandalone()
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt.value = event as BeforeInstallPromptEvent
  })
  window.addEventListener('appinstalled', () => {
    installed.value = true
    deferredPrompt.value = null
  })
}

export function usePwaInstall() {
  registerPwaInstallListeners()
  const canPrompt = computed(() => !installed.value && deferredPrompt.value !== null)
  const showIosHint = computed(() => !installed.value && !canPrompt.value && isIosSafari())
  /** Hide the whole install block when already installed or when nothing can be offered. */
  const visible = computed(() => canPrompt.value || showIosHint.value)

  async function install(): Promise<void> {
    const event = deferredPrompt.value
    if (!event) return
    await event.prompt()
    const { outcome } = await event.userChoice
    deferredPrompt.value = null
    if (outcome === 'accepted') installed.value = true
  }

  return { canPrompt, showIosHint, visible, install }
}
