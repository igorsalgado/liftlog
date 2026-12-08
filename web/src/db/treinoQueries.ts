// Read helpers for the Treino screen (B-17). Kept apart from `repositories.ts` on purpose:
// they only read Dexie and never touch the outbox.
import { db } from './dexie'
import { getMeta } from './repositories'
import type { ExerciseRecord, LocalDate, SetRecord } from './types'

/** Meta key holding the signed-in user's id (written by the login flow, B-16). */
export const USER_ID_META_KEY = 'userId'

/** Used only while no session id is stored yet, so the screen still works offline. */
export const FALLBACK_USER_ID = 'local'

export async function currentUserId(): Promise<string> {
  return (await getMeta<string>(USER_ID_META_KEY)) ?? FALLBACK_USER_ID
}

/**
 * Active exercises for the autocomplete, most recently trained first; exercises
 * without sets go last, by name.
 */
export async function listExercises(): Promise<ExerciseRecord[]> {
  const [exercises, sets, workouts] = await Promise.all([
    db.exercises.toArray(),
    db.sets.toArray(),
    db.workouts.toArray(),
  ])
  const dateById = new Map(workouts.filter((w) => w.deletedAt === null).map((w) => [w.id, w.date]))
  const lastDate = new Map<string, string>()
  for (const set of sets) {
    if (set.deletedAt !== null) continue
    const date = dateById.get(set.workoutId)
    if (date === undefined) continue
    const current = lastDate.get(set.exerciseId)
    if (current === undefined || date > current) lastDate.set(set.exerciseId, date)
  }
  return exercises
    .filter((e) => e.deletedAt === null)
    .sort((a, b) => {
      const da = lastDate.get(a.id) ?? ''
      const dbb = lastDate.get(b.id) ?? ''
      if (da !== dbb) return da < dbb ? 1 : -1
      return a.nameNorm.localeCompare(b.nameNorm)
    })
}

/**
 * Sets of the most recent workout before `before` that has this exercise, ordered by
 * `setNumber` (docs/DATA_MODEL.md, "Sugestão de valores"). Empty when never done.
 */
export async function lastSets(exerciseId: string, before: LocalDate): Promise<SetRecord[]> {
  const sets = (await db.sets.where('exerciseId').equals(exerciseId).toArray()).filter(
    (s) => s.deletedAt === null,
  )
  if (sets.length === 0) return []
  const workouts = await db.workouts.bulkGet([...new Set(sets.map((s) => s.workoutId))])
  const best = workouts
    .filter((w) => w !== undefined && w.deletedAt === null && w.date < before)
    .sort((a, b) => (a!.date < b!.date ? 1 : -1))[0]
  if (!best) return []
  const inWorkout = sets.filter((s) => s.workoutId === best.id)
  const firstSlot = Math.min(...inWorkout.map((s) => s.exerciseOrder))
  return inWorkout
    .filter((s) => s.exerciseOrder === firstSlot)
    .sort((a, b) => a.setNumber - b.setNumber)
}

/** Rows waiting in the outbox (the "N pendentes" chip). */
export function pendingCount(): Promise<number> {
  return db.outbox.count()
}

/**
 * Set 1 of the most recent workout before `before` that has this exercise, with that
 * workout's date (D6: pre-fill for the first set of an exercise). `null` if never done.
 */
export async function lastFirstSet(
  exerciseId: string,
  before: LocalDate,
): Promise<{ reps: number; weightKg: number; date: LocalDate } | null> {
  const first = (await lastSets(exerciseId, before))[0]
  if (!first) return null
  const workout = await db.workouts.get(first.workoutId)
  return workout ? { reps: first.reps, weightKg: first.weightKg, date: workout.date } : null
}
