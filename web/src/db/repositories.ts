// Local repositories over Dexie. They store and return raw rows: ids, names,
// workout titles and personal records are computed by the domain layer (`@/domain`).
import { db } from './dexie'
import { assertCurrentSets, SetsChangedError } from './editSets'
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
  expected?: readonly SetRecord[]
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
  await saveExerciseRows(input)
}

export function saveExerciseRows(input: SaveExerciseInput): Promise<SetRecord[]> {
  const now = input.now ?? nowIso()
  const { exercise, workout, exerciseOrder } = input

  return db.transaction('rw', [db.exercises, db.workouts, db.sets, db.outbox], async () => {
    const storedWorkout = await db.workouts.get(workout.id)
    const active = (
      await db.sets.where('[workoutId+exerciseOrder]').equals([workout.id, exerciseOrder]).toArray()
    ).filter(isActive)
    if (input.expected && storedWorkout?.deletedAt !== null) throw new SetsChangedError()
    assertCurrentSets(active, input.expected)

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

    if (!storedWorkout || storedWorkout.deletedAt !== null) {
      await db.workouts.put({ ...workout, updatedAt: now, deletedAt: null })
      await enqueue('workouts', [workout.id])
    }

    const keep = new Set(input.sets.map((s) => s.id))
    const stale = active.filter((s) => !keep.has(s.id))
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
    return rows
  })
}

/** Soft-deletes the active sets of one exercise slot in a workout and queues them. */
export async function removeExerciseFromDay(
  workoutId: string,
  exerciseOrder: number,
  now: Timestamp = nowIso(),
  expected?: readonly SetRecord[],
): Promise<void> {
  await db.transaction('rw', [db.sets, db.outbox], async () => {
    const active = (
      await db.sets.where('[workoutId+exerciseOrder]').equals([workoutId, exerciseOrder]).toArray()
    ).filter(isActive)
    assertCurrentSets(active, expected)
    const rows = active.map((s) => ({ ...s, updatedAt: now, deletedAt: now }))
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
function buildDay(
  workout: WorkoutRecord,
  sets: SetRecord[],
  exercises: ReadonlyMap<string, ExerciseRecord>,
): DayView | null {
  if (!isActive(workout)) return null
  const active = sets.filter(isActive)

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
  return (await buildDays([workout]))[0] ?? null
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
  return buildDays(workouts)
}

async function buildDays(workouts: WorkoutRecord[]): Promise<DayView[]> {
  const active = workouts.filter(isActive)
  if (active.length === 0) return []
  const sets = await db.sets
    .where('workoutId')
    .anyOf(active.map((w) => w.id))
    .toArray()
  const byWorkout = new Map<string, SetRecord[]>()
  const exerciseIds = new Set<string>()
  for (const set of sets) {
    if (!isActive(set)) continue
    exerciseIds.add(set.exerciseId)
    const list = byWorkout.get(set.workoutId)
    if (list) list.push(set)
    else byWorkout.set(set.workoutId, [set])
  }

  const exercises = new Map<string, ExerciseRecord>()
  for (const ex of await db.exercises.bulkGet([...exerciseIds])) {
    if (ex && isActive(ex)) exercises.set(ex.id, ex)
  }

  const days: DayView[] = []
  for (const workout of active) {
    const day = buildDay(workout, byWorkout.get(workout.id) ?? [], exercises)
    if (day) days.push(day)
  }
  return days
}

const HISTORY_BATCH_SIZE = 24

/** Pages by workout date. The cursor includes days without active sets so traversal always advances. */
export async function historyPage(
  { from, to }: HistoryRange,
  before?: LocalDate,
  limit = HISTORY_BATCH_SIZE,
): Promise<{ days: DayView[]; next: LocalDate | null }> {
  if (limit < 1) return { days: [], next: null }
  const first = from ?? MIN_DATE
  const last = to ?? MAX_DATE
  let cursor = before
  const days: DayView[] = []

  while (cursor === undefined || cursor > first) {
    const upper = cursor === undefined || cursor > last ? last : cursor
    const workouts = await db.workouts
      .where('date')
      .between(first, upper, true, upper !== cursor)
      .reverse()
      .limit(limit - days.length)
      .toArray()
    if (workouts.length === 0) break
    const count = limit - days.length
    days.push(...await buildDays(workouts))
    cursor = workouts[workouts.length - 1].date
    if (workouts.length < count) break
    if (days.length === limit) {
      const next = cursor > first && await db.workouts.where('date').between(first, cursor, true, false).first()
      return { days, next: next ? cursor : null }
    }
  }
  return { days, next: null }
}


/**
 * Every active set of an active exercise in an active workout, with the workout date.
 * Input for the RP rule in the domain layer (same exclusions as `GET /records`).
 */
export async function records(exerciseIds?: readonly string[]): Promise<RecordCandidate[]> {
  return Array.from(await readRecordCandidates(exerciseIds))
}

export async function readRecordCandidates(exerciseIds?: readonly string[]): Promise<Iterable<RecordCandidate>> {
  if (exerciseIds?.length === 0) return []
  const [sets, exercises, workouts] = await Promise.all([
    exerciseIds ? db.sets.where('exerciseId').anyOf([...exerciseIds]).toArray() : db.sets.toArray(),
    exerciseIds ? db.exercises.bulkGet([...exerciseIds]) : db.exercises.toArray(),
    exerciseIds ? Promise.resolve(undefined) : db.workouts.toArray(),
  ])
  const workoutRows = workouts ?? await db.workouts.bulkGet([...new Set(sets.map((s) => s.workoutId))])
  const exerciseById = new Map(exercises.flatMap((e) => e && isActive(e) ? [[e.id, e] as const] : []))
  const dateById = new Map(workoutRows.flatMap((w) => w && isActive(w) ? [[w.id, w.date] as const] : []))

  return (function* () {
    for (const set of sets) {
      if (!isActive(set)) continue
      const exercise = exerciseById.get(set.exerciseId)
      const date = dateById.get(set.workoutId)
      if (!exercise || date === undefined) continue
      yield {
        setId: set.id,
        exerciseId: exercise.id,
        name: exercise.name,
        nameNorm: exercise.nameNorm,
        category: exercise.category,
        weightKg: set.weightKg,
        reps: set.reps,
        date,
      }
    }
  })()
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
