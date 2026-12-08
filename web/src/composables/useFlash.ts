// Single entry point for transient success/error/info messages (top banner, safe-area aware).
import { showNotify } from 'vant'
import 'vant/es/notify/style'

type Kind = 'success' | 'error' | 'info'

const STYLE: Record<Kind, { type: 'success' | 'danger' | 'primary'; color: string; background: string }> = {
  success: { type: 'success', color: 'var(--on-accent)', background: 'var(--accent)' },
  error: { type: 'danger', color: '#fff', background: 'var(--danger)' },
  info: { type: 'primary', color: 'var(--text)', background: 'var(--surface-2)' },
}

function show(kind: Kind, message: string): void {
  const { type, color, background } = STYLE[kind]
  showNotify({
    type,
    message,
    color,
    background,
    position: 'top',
    duration: kind === 'error' ? 4000 : 2500,
    className: 'flash',
    teleport: 'body',
  })
}

export const flash = {
  success: (message: string) => show('success', message),
  error: (message: string) => show('error', message),
  info: (message: string) => show('info', message),
}

export function useFlash() {
  return flash
}
