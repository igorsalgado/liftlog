// Card "OK" with "Novo RP!" detection, in the same transaction as the write.
import { classifyNewSet, recordsAdded } from '@/domain/recordEvents'
import { toCents } from '@/domain/weight'
import { db } from './dexie'
import { exerciseEventFacts } from './recordEventsQueries'
import { saveExercise, type SaveExerciseInput } from './repositories'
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
    const before = await exerciseEventFacts(input.exercise.id)
    await saveExercise(input)
    const after = await exerciseEventFacts(input.exercise.id)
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
