import type { PlanTarget } from '@/api/workoutPlans'
import { weekday } from '@/domain/dates'
import { formatWeight } from '@/domain/weight'

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** The device's local calendar date, `YYYY-MM-DD`. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** `2026-12-07` → `Hoje · seg 07 dez`. */
export function todayLabel(date: string): string {
  return `Hoje · ${weekday(date)} ${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]}`
}

/** `12×20 · 10×30 · 10×30` (reps × kg). */
export function setsLine(sets: ReadonlyArray<{ reps: number; weightKg: number }>): string {
  return sets.map((s) => `${s.reps}×${formatWeight(s.weightKg)}`).join(' · ')
}

/** Reps typed by the user: an integer from 1 to 999, or `null`. */
export function parseReps(text: string): number | null {
  const value = text.trim()
  if (!/^\d{1,3}$/.test(value)) return null
  const reps = Number(value)
  return reps >= 1 ? reps : null
}

/** Kg typed by the user (`2,5` or `2.5`): 0 to 999.99 with up to 2 decimals, or `null`. */
export function parseWeight(text: string): number | null {
  const value = text.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null
  return Number(value)
}

/** Kg as shown in a field: `2,5`. */
export function weightText(weightKg: number): string {
  return formatWeight(weightKg)
}

/** Local calendar dates are display strings and carry no time zone. */
export function shortDate(date: string): string {
  return date.split('-').reverse().join('/')
}

export function planTargetText(target: PlanTarget, includeSets = true): string {
  const reps = target.reps_min === target.reps_max ? target.reps_min : `${target.reps_min}–${target.reps_max}`
  const weight = target.weight_kg == null ? '' : ` · ${weightText(target.weight_kg)} kg`
  const sets = includeSets ? `${target.sets} × ` : ''
  return `${sets}${reps} reps${weight}`
}
