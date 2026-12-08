/** Display helpers of the history screen (docs/UI_SPEC.md section 3). Pure. */
import { addDays, weekday } from '@/domain/dates'
import { capitalize } from '@/domain/categories'
import { formatWeight } from '@/domain/weight'
import { workoutTitle } from '@/domain/workoutTitle'
import type { DayView, LocalDate, SetRecord } from '@/db/types'

export type HistoryPeriod = '7' | '30' | 'all'

export const PERIODS: ReadonlyArray<{ value: HistoryPeriod; label: string }> = [
  { value: '7', label: '7 dias' },
  { value: '30', label: '30 dias' },
  { value: 'all', label: 'Tudo' },
]

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Today's local calendar date, `YYYY-MM-DD`. */
export function localToday(now: Date = new Date()): LocalDate {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Inclusive lower bound of the period; `undefined` for "Tudo". */
export function periodFrom(period: HistoryPeriod, today: LocalDate): LocalDate | undefined {
  if (period === 'all') return undefined
  return addDays(today, -(Number(period) - 1))
}

/** `2026-12-07` → `Seg, 07 dez`. */
export function shortDate(date: LocalDate): string {
  return `${capitalize(weekday(date))}, ${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]}`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function dayTitle(day: DayView): string {
  return workoutTitle(day.exercises.map((e) => e.exercise.category))
}

/** `Seg, 07 dez · 7 exercícios · 20 séries`. */
export function daySubtitle(day: DayView): string {
  const sets = day.exercises.reduce((total, e) => total + e.sets.length, 0)
  return [
    shortDate(day.workout.date),
    plural(day.exercises.length, 'exercício', 'exercícios'),
    plural(sets, 'série', 'séries'),
  ].join(' · ')
}

/** `12×20 · 10×30 · 10×30`. */
export function setsLine(sets: readonly SetRecord[]): string {
  return sets.map((s) => `${s.reps}×${formatWeight(s.weightKg)}`).join(' · ')
}

