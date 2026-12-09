import { readRecordCandidates } from '@/db/repositories'
import type { RecordCandidate } from '@/db/types'
import { type CategoryRecords, type ExerciseInfo, type SetFact, recordsByCategory } from '@/domain/records'

/**
 * Dexie candidates -> RP per category, with the shared domain rule (same as `GET /records`).
 * Local sets have no `createdAt`: two sets that tie on weight, reps and date show the same
 * values, so the final tie-break falls back to the set id without changing what is displayed.
 */
export function toCategoryRecords(candidates: Iterable<RecordCandidate>): CategoryRecords[] {
  const exercises = new Map<string, ExerciseInfo>()
  function* facts(): Iterable<SetFact> {
    for (const c of candidates) {
      if (!exercises.has(c.exerciseId)) {
        exercises.set(c.exerciseId, {
          id: c.exerciseId,
          name: c.name,
          nameNorm: c.nameNorm,
          category: c.category,
        })
      }
      yield {
        id: c.setId,
        exerciseId: c.exerciseId,
        date: c.date,
        createdAt: '',
        reps: c.reps,
        weightKg: c.weightKg,
      }
    }
  }
  return recordsByCategory(facts(), exercises)
}

export async function loadCategoryRecords(): Promise<CategoryRecords[]> {
  return toCategoryRecords(await readRecordCandidates())
}
