/**
 * Category performance (ADR-17): strength progression per category, volume-weighted.
 * Pure TS: dates and data are injected, nothing is stored. See docs/features/desempenho-categorias.md.
 */
import { CATEGORIES, type Category } from './categories'

/** One active set with its workout date (`YYYY-MM-DD`). */
export interface PerfSet {
  exerciseId: string
  date: string
  reps: number
  weightKg: number
}

export interface PerfExercise {
  id: string
  name: string
  category: Category
}

/** Inclusive date bounds; `null` means unbounded. */
export interface PerfPeriod {
  from: string | null
  to: string | null
}

export type PerformancePeriod = '30' | '90' | 'all'

export interface ExerciseProgress {
  included: boolean
  /** Clamped log gain; 0 when not included. */
  gain: number
  volume: number
  sessions: number
}

export interface CategoryPerformance {
  category: Category
  /** Fraction (0.049 = +4,9%); 0 when `included` is 0. */
  progress: number
  volume: number
  included: number
  withoutComparison: number
  top?: { exerciseId: string; name: string; contribution: number }
}

export const MAX_ELIGIBLE_REPS = 12
export const GAIN_LIMIT = Math.log(1.5)

/** Epley estimate; `null` for sets outside 1..12 reps or without load. */
export function e1rm(weightKg: number, reps: number): number | null {
  if (!(weightKg > 0) || !Number.isInteger(reps) || reps < 1 || reps > MAX_ELIGIBLE_REPS) return null
  return weightKg * (1 + reps / 30)
}

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** `days` ending today (inclusive both ends), or everything. */
export function periodFrom(period: PerformancePeriod, today: string): PerfPeriod {
  if (period === 'all') return { from: null, to: today }
  return { from: addDaysIso(today, -(Number(period) - 1)), to: today }
}

function inPeriod(date: string, period: PerfPeriod): boolean {
  return (period.from === null || date >= period.from) && (period.to === null || date <= period.to)
}

export function exerciseProgress(sets: readonly PerfSet[], period: PerfPeriod): ExerciseProgress {
  let volume = 0
  const bestByDate = new Map<string, number>()
  for (const s of sets) {
    if (!inPeriod(s.date, period)) continue
    volume += s.reps * s.weightKg
    const est = e1rm(s.weightKg, s.reps)
    if (est === null) continue
    const prev = bestByDate.get(s.date)
    if (prev === undefined || est > prev) bestByDate.set(s.date, est)
  }
  const dates = [...bestByDate.keys()].sort()
  if (dates.length < 2) return { included: false, gain: 0, volume, sessions: dates.length }
  const start = bestByDate.get(dates[0]) as number
  const end = bestByDate.get(dates[dates.length - 1]) as number
  const gain = Math.max(-GAIN_LIMIT, Math.min(GAIN_LIMIT, Math.log(end / start)))
  return { included: true, gain, volume, sessions: dates.length }
}

/** Always the 5 categories, ranked: progress desc, volume desc, fixed order; no data last. */
export function categoryProgress(
  exercises: readonly PerfExercise[],
  setsByExercise: ReadonlyMap<string, readonly PerfSet[]>,
  period: PerfPeriod,
): CategoryPerformance[] {
  const result: CategoryPerformance[] = CATEGORIES.map((category) => {
    const rows: { ex: PerfExercise; p: ExerciseProgress }[] = []
    let withoutComparison = 0
    for (const ex of exercises) {
      if (ex.category !== category) continue
      const p = exerciseProgress(setsByExercise.get(ex.id) ?? [], period)
      if (p.included) rows.push({ ex, p })
      else if (p.volume > 0 || p.sessions > 0) withoutComparison += 1
    }
    const volume = rows.reduce((sum, r) => sum + r.p.volume, 0)
    let progress = 0
    let top: CategoryPerformance['top']
    for (const { ex, p } of rows) {
      const weight = volume > 0 ? p.volume / volume : 1 / rows.length
      const contribution = weight * p.gain
      progress += contribution
      if (top === undefined || contribution > top.contribution) {
        top = { exerciseId: ex.id, name: ex.name, contribution }
      }
    }
    return { category, progress, volume, included: rows.length, withoutComparison, top }
  })
  const order = (c: Category) => CATEGORIES.indexOf(c)
  return result.sort((a, b) => {
    if ((a.included > 0) !== (b.included > 0)) return a.included > 0 ? -1 : 1
    if (a.included === 0) return order(a.category) - order(b.category)
    return b.progress - a.progress || b.volume - a.volume || order(a.category) - order(b.category)
  })
}

/** `0.049` -> `+4,9%`; `-0.021` -> `−2,1%`; zero -> `0,0%`. Half-up, one decimal. */
export function formatProgress(progress: number): string {
  const tenths = Math.floor(Math.abs(progress) * 1000 + 0.5 + 1e-9)
  if (tenths === 0) return '0,0%'
  const text = `${Math.floor(tenths / 10)},${tenths % 10}%`
  return `${progress < 0 ? '−' : '+'}${text}`
}

/** Group sets by exercise id. */
export function groupSets(sets: readonly PerfSet[]): Map<string, PerfSet[]> {
  const map = new Map<string, PerfSet[]>()
  for (const s of sets) {
    const list = map.get(s.exerciseId)
    if (list) list.push(s)
    else map.set(s.exerciseId, [s])
  }
  return map
}
