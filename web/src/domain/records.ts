/**
 * Personal records (RP), calculated and never stored (docs/CONTRACT.md section 3).
 * Mirror of the pure part of `backend/app/services/records.py`.
 *
 * Callers pass only active data: sets, workouts and exercises with `deletedAt` are left out.
 *
 * Rules:
 * - RP of an exercise: highest weight; tie -> more reps; tie -> the oldest (workout date, then
 *   `createdAt`, then `id`, so the result never depends on row order).
 * - RP broken on a day: the exercise's top weight that day is strictly greater than on any
 *   earlier day. The first record of an exercise counts.
 */
import { CATEGORIES, type Category } from './categories'
import { toCents } from './weight'

/** One active set with the date of its workout. */
export interface SetFact {
  id: string
  exerciseId: string
  /** Local workout date, `YYYY-MM-DD`. */
  date: string
  /** UTC ISO 8601 with milliseconds, fixed width, so string order is time order. */
  createdAt: string
  reps: number
  weightKg: number
}

export interface ExerciseInfo {
  id: string
  name: string
  nameNorm: string
  category: Category
}

export interface RecordItem {
  exerciseId: string
  name: string
  weightKg: number
  reps: number
  date: string
}

export interface CategoryRecords {
  category: Category
  items: RecordItem[]
}

type SortKey = readonly (number | string)[]

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

function recordKey(fact: SetFact): SortKey {
  return [-toCents(fact.weightKg), -fact.reps, fact.date, fact.createdAt, fact.id]
}

function dayBestKey(fact: SetFact): SortKey {
  return [-toCents(fact.weightKg), -fact.reps, fact.createdAt, fact.id]
}

/** The record set of each exercise, keyed by `exerciseId`. */
export function personalRecords(facts: Iterable<SetFact>): Map<string, SetFact> {
  const best = new Map<string, SetFact>()
  for (const fact of facts) {
    const current = best.get(fact.exerciseId)
    if (current === undefined || compareKeys(recordKey(fact), recordKey(current)) < 0) {
      best.set(fact.exerciseId, fact)
    }
  }
  return best
}

/**
 * Always the 5 categories in the fixed order; items by weight desc, reps desc, name.
 * The category is the exercise's current one. Facts of unknown exercises are ignored.
 */
export function recordsByCategory(
  facts: Iterable<SetFact>,
  exercises: ReadonlyMap<string, ExerciseInfo>,
): CategoryRecords[] {
  const buckets = new Map<Category, [ExerciseInfo, SetFact][]>(CATEGORIES.map((c) => [c, []]))
  for (const [exerciseId, fact] of personalRecords(facts)) {
    const info = exercises.get(exerciseId)
    if (info !== undefined) buckets.get(info.category)?.push([info, fact])
  }
  return CATEGORIES.map((category) => {
    const entries = buckets.get(category) ?? []
    entries.sort(([ia, fa], [ib, fb]) =>
      compareKeys(
        [-toCents(fa.weightKg), -fa.reps, ia.nameNorm, ia.id],
        [-toCents(fb.weightKg), -fb.reps, ib.nameNorm, ib.id],
      ),
    )
    const items = entries.map(([info, fact]) => ({
      exerciseId: info.id,
      name: info.name,
      weightKg: fact.weightKg,
      reps: fact.reps,
      date: fact.date,
    }))
    return { category, items }
  })
}

/**
 * Exercises that set a record on `day`, with the best set of that day, keyed by `exerciseId`.
 * The best set of the day is the highest weight, then the most reps. Facts dated after `day`
 * are ignored. Used by the Markdown export and the "RP batido" badge.
 */
export function recordsBrokenOn(facts: Iterable<SetFact>, day: string): Map<string, SetFact> {
  return recordsBrokenOnDays(facts, [day]).get(day) ?? new Map()
}

/** Traverses the baseline once even when several days are requested. */
export function recordsBrokenOnDays(
  facts: Iterable<SetFact>,
  days: readonly string[],
): Map<string, Map<string, SetFact>> {
  const broken = new Map<string, Map<string, SetFact>>()
  if (days.length === 0) return broken
  const requested = new Set(days)
  const sorted = [...requested].sort()
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const earlierMax = new Map<string, number>()
  const bestByDate = new Map<string, Map<string, SetFact>>()
  for (const fact of facts) {
    if (fact.date < first) {
      const previous = earlierMax.get(fact.exerciseId)
      const cents = toCents(fact.weightKg)
      if (previous === undefined || cents > previous) earlierMax.set(fact.exerciseId, cents)
    } else if (fact.date <= last) {
      let best = bestByDate.get(fact.date)
      if (best === undefined) {
        best = new Map()
        bestByDate.set(fact.date, best)
      }
      const current = best.get(fact.exerciseId)
      if (current === undefined || compareKeys(dayBestKey(fact), dayBestKey(current)) < 0) {
        best.set(fact.exerciseId, fact)
      }
    }
  }

  for (const date of [...bestByDate.keys()].sort()) {
    const records = new Map<string, SetFact>()
    for (const [exerciseId, best] of bestByDate.get(date)!) {
      const previous = earlierMax.get(exerciseId)
      const cents = toCents(best.weightKg)
      if (previous === undefined || cents > previous) {
        earlierMax.set(exerciseId, cents)
        if (requested.has(date)) records.set(exerciseId, best)
      }
    }
    if (records.size > 0) broken.set(date, records)
  }
  return broken
}
