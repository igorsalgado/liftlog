/**
 * "Novo RP!" detection (docs/features/aviso-novo-rp.md section 3). Pure TypeScript.
 * Order of a set inside an exercise timeline: (date, exerciseOrder, setNumber, id).
 * - `first`: no active set of the exercise on an earlier day (baseline session, no flash).
 * - `new`: weight strictly greater than every previous set, and that best weight is > 0.
 * - `none`: anything else (tie, 0 kg).
 */
import { toCents } from './weight'

export interface EventFact {
  id: string
  exerciseId: string
  /** Local workout date, `YYYY-MM-DD`. */
  date: string
  exerciseOrder: number
  setNumber: number
  weightKg: number
}

export type NewSetKind = 'first' | 'new' | 'none'

export interface NewSetResult {
  kind: NewSetKind
  /** Heaviest previous set, present when `kind` is `new`. */
  previous?: { weightKg: number; date: string }
}

function compareFacts(a: EventFact, b: EventFact): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.exerciseOrder !== b.exerciseOrder) return a.exerciseOrder - b.exerciseOrder
  if (a.setNumber !== b.setNumber) return a.setNumber - b.setNumber
  if (a.id !== b.id) return a.id < b.id ? -1 : 1
  return 0
}

/** Classifies `candidate` against the facts that come before it (the candidate itself is ignored). */
export function classifyNewSet(history: Iterable<EventFact>, candidate: EventFact): NewSetResult {
  let earlierDay = false
  let best: EventFact | undefined
  for (const fact of history) {
    if (fact.id === candidate.id || compareFacts(fact, candidate) >= 0) continue
    if (fact.date < candidate.date) earlierDay = true
    if (best === undefined || toCents(fact.weightKg) > toCents(best.weightKg)) best = fact
  }
  if (!earlierDay || best === undefined) return { kind: 'first' }
  const max = toCents(best.weightKg)
  if (max > 0 && toCents(candidate.weightKg) > max) {
    return { kind: 'new', previous: { weightKg: best.weightKg, date: best.date } }
  }
  return { kind: 'none' }
}

/** Ids of the `new` sets in the whole timeline of one exercise. */
export function newRecordSets(facts: EventFact[]): Set<string> {
  const sorted = [...facts].sort(compareFacts)
  const result = new Set<string>()
  let max = -1
  sorted.forEach((fact, index) => {
    const cents = toCents(fact.weightKg)
    const earlierDay = index > 0 && sorted[0].date < fact.date
    if (earlierDay && max > 0 && cents > max) result.add(fact.id)
    if (cents > max) max = cents
  })
  return result
}

/** Sets that are `new` in `after` and were not `new` with the same weight in `before`. */
export function recordsAdded(before: EventFact[], after: EventFact[]): EventFact[] {
  const was = new Map<string, number>()
  const beforeNew = newRecordSets(before)
  for (const fact of before) if (beforeNew.has(fact.id)) was.set(fact.id, toCents(fact.weightKg))
  const afterNew = newRecordSets(after)
  return after.filter(
    (fact) => afterNew.has(fact.id) && was.get(fact.id) !== toCents(fact.weightKg),
  )
}
