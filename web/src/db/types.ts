// Local (Dexie) row shapes, in camelCase. The wire format (snake_case) lives in
// `@/api/types` and the conversion in `@/api/mappers`.
// Shared with the domain layer (B-13): import these types instead of redefining them.

export const CATEGORIES = ['braco', 'ombro', 'costas', 'pernas', 'peito'] as const
export type Category = (typeof CATEGORIES)[number]

/** UTC ISO 8601 timestamp with milliseconds, e.g. `2026-12-07T21:15:03.120Z`. */
export type Timestamp = string

/** Local calendar date of a workout, `YYYY-MM-DD`. */
export type LocalDate = string

export type EntityName = 'exercises' | 'workouts' | 'sets'

interface Syncable {
  updatedAt: Timestamp
  deletedAt: Timestamp | null
}

export interface ExerciseRecord extends Syncable {
  id: string
  /** As typed by the user (trimmed). */
  name: string
  /** `normalize(name)` from the domain layer; indexed for lookups. */
  nameNorm: string
  category: Category
}

export interface WorkoutRecord extends Syncable {
  id: string
  date: LocalDate
}

export interface SetRecord extends Syncable {
  id: string
  workoutId: string
  exerciseId: string
  exerciseOrder: number
  setNumber: number
  reps: number
  /** Kilograms, at most 2 decimal places. */
  weightKg: number
}

export interface OutboxEntry {
  /** Auto-increment, defines send order. */
  seq?: number
  entity: EntityName
  entityId: string
}

export interface MetaEntry {
  key: string
  value: unknown
}

/** One exercise inside a day, with its active sets ordered by `setNumber`. */
export interface DayExercise {
  exerciseOrder: number
  exercise: ExerciseRecord
  sets: SetRecord[]
}

/** A workout day with its exercises ordered by `exerciseOrder`. */
export interface DayView {
  workout: WorkoutRecord
  exercises: DayExercise[]
}

/**
 * Raw input for personal-record (RP) computation: one active set together with
 * its exercise and the workout date. The RP rule itself lives in the domain layer.
 */
export interface RecordCandidate {
  setId: string
  exerciseId: string
  name: string
  nameNorm: string
  category: Category
  weightKg: number
  reps: number
  date: LocalDate
}
