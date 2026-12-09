// Single entry point for transient messages (success / error / info), optionally with one
// action (e.g. "Desfazer"). One message at a time: a new one replaces the current one.
// Rendered by `components/FlashMessage.vue`, mounted once in App.vue.
import { readonly, shallowRef } from 'vue'

export type FlashKind = 'success' | 'error' | 'info' | 'record'

export interface FlashAction {
  label: string
  run: () => void | Promise<void>
}

export interface FlashOptions {
  action?: FlashAction
  /** Second line of text (used by `record`). */
  detail?: string
  /** Overrides the default duration (ms). */
  durationMs?: number
}

export interface FlashState {
  id: number
  kind: FlashKind
  message: string
  detail?: string
  action?: FlashAction
}

export const FLASH_MS = { plain: 2500, action: 5000, error: 6000 } as const

const current = shallowRef<FlashState | null>(null)
let counter = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function dismissFlash(): void {
  clearTimeout(timer)
  current.value = null
}

function show(kind: FlashKind, message: string, options: FlashOptions = {}): number {
  clearTimeout(timer)
  const { action, detail } = options
  current.value = { id: ++counter, kind, message, ...(detail ? { detail } : {}), ...(action ? { action } : {}) }
  const duration =
    options.durationMs ??
    (kind === 'error' ? FLASH_MS.error : action ? FLASH_MS.action : FLASH_MS.plain)
  timer = setTimeout(dismissFlash, duration)
  return counter
}

/** Runs the action of the visible message once, closing the message first. */
export async function runFlashAction(): Promise<void> {
  const action = current.value?.action
  dismissFlash()
  await action?.run()
}

export const flash = {
  success: (message: string, options?: FlashOptions) => show('success', message, options),
  error: (message: string, options?: FlashOptions) => show('error', message, options),
  info: (message: string, options?: FlashOptions) => show('info', message, options),
  record: (message: string, options?: FlashOptions) => show('record', message, options),
}

export function useFlash() {
  function updateMessage(id: number, message: string): void {
    if (current.value?.id === id) current.value = { ...current.value, message }
  }

  return { ...flash, current: readonly(current), dismiss: dismissFlash, runAction: runFlashAction, updateMessage }
}
