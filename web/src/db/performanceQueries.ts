import { db } from './dexie'
import type { Category } from './types'
import {
  type PerfExercise,
  type PerfSet,
  categoryProgress,
  groupSets,
  periodFrom,
} from '@/domain/performance'
import { localToday } from '@/components/historico/format'

export interface PerformanceInput {
  exercises: PerfExercise[]
  sets: PerfSet[]
}

/** Active sets (active workout and exercise) with date >= `from`; `null` reads everything. */
export async function loadPerformanceInput(from: string | null): Promise<PerformanceInput> {
  const workouts = (
    from === null ? await db.workouts.toArray() : await db.workouts.where('date').aboveOrEqual(from).toArray()
  ).filter((w) => w.deletedAt === null)
  const dateById = new Map(workouts.map((w) => [w.id, w.date]))
  const rows = (await db.sets.where('workoutId').anyOf([...dateById.keys()]).toArray()).filter(
    (s) => s.deletedAt === null,
  )
  const exerciseIds = [...new Set(rows.map((s) => s.exerciseId))]
  const found = await db.exercises.bulkGet(exerciseIds)
  const exercises: PerfExercise[] = []
  const active = new Set<string>()
  for (const e of found) {
    if (e && e.deletedAt === null) {
      exercises.push({ id: e.id, name: e.name, category: e.category })
      active.add(e.id)
    }
  }
  const sets: PerfSet[] = []
  for (const s of rows) {
    const date = dateById.get(s.workoutId)
    if (date !== undefined && active.has(s.exerciseId)) {
      sets.push({ exerciseId: s.exerciseId, date, reps: s.reps, weightKg: s.weightKg })
    }
  }
  return { exercises, sets }
}

/**
 * Progress of one category as a fraction (0.049 = +4,9%) over the last `days` days;
 * `null` when it has no comparable exercise. Same rule as the RP screen.
 */
export async function categoryProgressFor(
  category: Category,
  opts: { days: number },
): Promise<number | null> {
  const period = periodFrom(String(opts.days) as '30' | '90', localToday())
  const { exercises, sets } = await loadPerformanceInput(period.from)
  const row = categoryProgress(exercises, groupSets(sets), period).find((c) => c.category === category)
  return row === undefined || row.included === 0 ? null : row.progress
}
