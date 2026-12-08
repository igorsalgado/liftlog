// Local repositories over Dexie. They store and return raw rows: ids, names,
// workout titles and personal records are computed by the domain layer (`@/domain`).
import { db } from './dexie'
import type {
  Category,
  DayExercise,
  DayView,
  EntityName,
  ExerciseRecord,
  LocalDate,
  OutboxEntry,
  RecordCandidate,
  SetRecord,
  Timestamp,
  WorkoutRecord,
} from './types'

export interface SaveExerciseInput {
  exercise: { id: string; name: string; nameNorm: string; category: Category }
  workout: { id: string; date: LocalDate }
  /** Position of the exercise in the workout (0, 1, 2…). */
  exerciseOrder: number
  /** The full list of sets of this exercise slot; any other active set in the slot is deleted. */
  sets: Array<{ id: string; setNumber: number; reps: number; weightKg: number }>
  /** Defaults to the current time. */
  now?: Timestamp
}

const nowIso = (): Timestamp => new Date().toISOString()

// `YYYY-MM-DD` strings sort chronologically; these bound every valid date.
const MIN_DATE = '0000-00-00'
const MAX_DATE = '9999-99-99'

const isActive = (row: { deletedAt: Timestamp | null }): boolean => row.deletedAt === null

function enqueue(entity: EntityName, ids: string[]): Promise<unknown> {
  if (ids.length === 0) return Promise.resolve()
  return db.outbox.bulkAdd(ids.map((entityId): OutboxEntry => ({ entity, entityId })))
}

/**
 * Saves one exercise card (the "OK" button, docs/SYNC.md "Escrita local"): upserts the
 * exercise and the workout, overwrites the sets of the slot `workoutId + exerciseOrder`
 * and queues every written row in the outbox, all in one transaction.
 */
export async function saveExercise(input: SaveExerciseInput): Promise<void> {
  const now = input.now ?? nowIso()
  const { exercise, workout, exerciseOrder } = input

  await db.transaction('rw', [db.exercises, db.workouts, db.sets, db.outbox], async () => {
    const storedExercise = await db.exercises.get(exercise.id)
    if (
      !storedExercise ||
      storedExercise.deletedAt !== null ||
      storedExercise.name !== exercise.name ||
      storedExercise.nameNorm !== exercise.nameNorm ||
      storedExercise.category !== exercise.category
    ) {
      await db.exercises.put({ ...exercise, updatedAt: now, deletedAt: null })
      await enqueue('exercises', [exercise.id])
    }

    const storedWorkout = await db.workouts.get(workout.id)
    if (!storedWorkout || storedWorkout.deletedAt !== null) {
      await db.workouts.put({ ...workout, updatedAt: now, deletedAt: null })
      await enqueue('workouts', [workout.id])
    }

    const keep = new Set(input.sets.map((s) => s.id))
    const stale = (
      await db.sets.where('[workoutId+exerciseOrder]').equals([workout.id, exerciseOrder]).toArray()
    ).filter((s) => isActive(s) && !keep.has(s.id))
    const rows: SetRecord[] = [
      ...stale.map((s) => ({ ...s, updatedAt: now, deletedAt: now })),
      ...input.sets.map((s) => ({
        ...s,
        workoutId: workout.id,
        exerciseId: exercise.id,
        exerciseOrder,
        updatedAt: now,
        deletedAt: null,
      })),
    ]
    await db.sets.bulkPut(rows)
    await enqueue(
      'sets',
      rows.map((r) => r.id),
    )
  })
}

/** Soft-deletes the active sets of one exercise slot in a workout and queues them. */
export async function removeExerciseFromDay(
  workoutId: string,
  exerciseOrder: number,
  now: Timestamp = nowIso(),
): Promise<void> {
  await db.transaction('rw', [db.sets, db.outbox], async () => {
    const rows = (
      await db.sets.where('[workoutId+exerciseOrder]').equals([workoutId, exerciseOrder]).toArray()
    )
      .filter(isActive)
      .map((s) => ({ ...s, updatedAt: now, deletedAt: now }))
    await db.sets.bulkPut(rows)
    await enqueue(
      'sets',
      rows.map((r) => r.id),
    )
  })
}

/** Soft-deletes the given sets (`deletedAt = updatedAt = now`) and queues them. */
export async function deleteSets(ids: string[], now: Timestamp = nowIso()): Promise<void> {
  await db.transaction('rw', [db.sets, db.outbox], async () => {
    const rows = (await db.sets.bulkGet(ids))
      .filter((s): s is SetRecord => s !== undefined && isActive(s))
      .map((s) => ({ ...s, updatedAt: now, deletedAt: now }))
    await db.sets.bulkPut(rows)
    await enqueue(
      'sets',
      rows.map((r) => r.id),
    )
  })
}

/** Groups active sets of active exercises by slot; `null` if nothing is left. */
async function buildDay(workout: WorkoutRecord, sets: SetRecord[]): Promise<DayView | null> {
  if (!isActive(workout)) return null
  const active = sets.filter(isActive)
  const exerciseIds = [...new Set(active.map((s) => s.exerciseId))]
  const exercises = new Map<string, ExerciseRecord>()
  for (const ex of await db.exercises.bulkGet(exerciseIds)) {
    if (ex && isActive(ex)) exercises.set(ex.id, ex)
  }

  const slots = new Map<number, DayExercise>()
  for (const set of active) {
    const exercise = exercises.get(set.exerciseId)
    if (!exercise) continue
    const slot = slots.get(set.exerciseOrder)
    if (slot) slot.sets.push(set)
    else slots.set(set.exerciseOrder, { exerciseOrder: set.exerciseOrder, exercise, sets: [set] })
  }
  if (slots.size === 0) return null

  const dayExercises = [...slots.values()].sort((a, b) => a.exerciseOrder - b.exerciseOrder)
  for (const slot of dayExercises) slot.sets.sort((a, b) => a.setNumber - b.setNumber)
  return { workout, exercises: dayExercises }
}

/** One workout day, or `null` when the workout has no active sets. */
export async function listDay(workoutId: string): Promise<DayView | null> {
  const workout = await db.workouts.get(workoutId)
  if (!workout) return null
  return buildDay(workout, await db.sets.where('workoutId').equals(workoutId).toArray())
}

export interface HistoryRange {
  /** Inclusive; omit for no lower bound. */
  from?: LocalDate
  /** Inclusive; omit for no upper bound. */
  to?: LocalDate
}

/** Workout days in the range, most recent first; days without active sets are omitted. */
export async function history(range: HistoryRange = {}): Promise<DayView[]> {
  const workouts = await db.workouts
    .where('date')
    .between(range.from ?? MIN_DATE, range.to ?? MAX_DATE, true, true)
    .reverse()
    .toArray()
  const active = workouts.filter(isActive)
  const sets = await db.sets
    .where('workoutId')
    .anyOf(active.map((w) => w.id))
    .toArray()
  const byWorkout = new Map<string, SetRecord[]>()
  for (const set of sets) {
    const list = byWorkout.get(set.workoutId)
    if (list) list.push(set)
    else byWorkout.set(set.workoutId, [set])
  }

  const days: DayView[] = []
  for (const workout of active) {
    const day = await buildDay(workout, byWorkout.get(workout.id) ?? [])
    if (day) days.push(day)
  }
  return days
}


/**
 * Every active set of an active exercise in an active workout, with the workout date.
 * Input for the RP rule in the domain layer (same exclusions as `GET /records`).
 */
export async function records(): Promise<RecordCandidate[]> {
  const [sets, exercises, workouts] = await Promise.all([
    db.sets.toArray(),
    db.exercises.toArray(),
    db.workouts.toArray(),
  ])
  const exerciseById = new Map(exercises.filter(isActive).map((e) => [e.id, e]))
  const dateById = new Map(workouts.filter(isActive).map((w) => [w.id, w.date]))

  const out: RecordCandidate[] = []
  for (const set of sets) {
    if (!isActive(set)) continue
    const exercise = exerciseById.get(set.exerciseId)
    const date = dateById.get(set.workoutId)
    if (!exercise || date === undefined) continue
    out.push({
      setId: set.id,
      exerciseId: exercise.id,
      name: exercise.name,
      nameNorm: exercise.nameNorm,
      category: exercise.category,
      weightKg: set.weightKg,
      reps: set.reps,
      date,
    })
  }
  return out
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
