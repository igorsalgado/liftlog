// Card "OK" with "Novo RP!" detection, in the same transaction as the write.
import { classifyNewSet, recordsAdded } from '@/domain/recordEvents'
import { toCents } from '@/domain/weight'
import { db } from './dexie'
import { exerciseTimeline, toExerciseEventFacts } from './recordEventsQueries'
import { saveExerciseRows, type SaveExerciseInput } from './repositories'
import type { Category } from './types'

export interface NewRecordInfo {
  exerciseId: string
  exerciseName: string
  category: Category
  previousKg: number
  newKg: number
}

/** Like `saveExercise`, and returns the best new record of the save (one per save), if any. */
export async function saveExerciseWithRecords(
  input: SaveExerciseInput,
): Promise<NewRecordInfo | null> {
  return db.transaction('rw', [db.exercises, db.workouts, db.sets, db.outbox], async () => {
    const { sets, dates } = await exerciseTimeline(input.exercise.id)
    const before = toExerciseEventFacts(sets, dates)
    const saved = await saveExerciseRows(input)
    const changed = new Map(saved.map((set) => [set.id, set]))
    const afterSets = sets.filter((set) => !changed.has(set.id))
    for (const set of changed.values()) {
      if (set.deletedAt === null && set.exerciseId === input.exercise.id) afterSets.push(set)
    }
    if (!dates.has(input.workout.id)) {
      // An existing workout outside the timeline may retain its original date.
      const workout = await db.workouts.get(input.workout.id)
      if (workout?.deletedAt === null) dates.set(workout.id, workout.date)
    }
    const after = toExerciseEventFacts(afterSets, dates)
    const added = recordsAdded(before, after)
    if (added.length === 0) return null
    const best = added.reduce((a, b) => (toCents(b.weightKg) > toCents(a.weightKg) ? b : a))
    const verdict = classifyNewSet(after, best)
    return {
      exerciseId: input.exercise.id,
      exerciseName: input.exercise.name,
      category: input.exercise.category,
      previousKg: verdict.previous?.weightKg ?? 0,
      newKg: best.weightKg,
    }
  })
}
