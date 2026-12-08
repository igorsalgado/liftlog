// camelCase (Dexie) <-> snake_case (API) for the rows of POST /sync.
import type { EntityName, ExerciseRecord, SetRecord, WorkoutRecord } from '@/db/types'
import type {
  ApiChanges,
  ApiExerciseRow,
  ApiRejected,
  ApiSetRow,
  ApiSyncRequest,
  ApiSyncResponse,
  ApiWorkoutRow,
  RejectionCode,
} from './types'

/** Rounds to 2 decimal places, the precision the API accepts for `weight_kg`. */
export function roundWeight(kg: number): number {
  if (!Number.isFinite(kg)) throw new RangeError(`weight_kg inválido: ${kg}`)
  // toPrecision absorbs binary noise first (1.005 * 100 = 100.49999…).
  return Math.round(Number((kg * 100).toPrecision(12))) / 100
}

export function exerciseToApi(row: ExerciseRecord): ApiExerciseRow {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    updated_at: row.updatedAt,
    deleted_at: row.deletedAt,
  }
}

/**
 * The API does not send `name_norm`; the caller passes the domain `normalize`
 * (`@/domain`) so this layer does not duplicate the rule.
 */
export function exerciseFromApi(
  row: ApiExerciseRow,
  normalize: (name: string) => string,
): ExerciseRecord {
  return {
    id: row.id,
    name: row.name,
    nameNorm: normalize(row.name),
    category: row.category,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }
}

export function workoutToApi(row: WorkoutRecord): ApiWorkoutRow {
  return { id: row.id, date: row.date, updated_at: row.updatedAt, deleted_at: row.deletedAt }
}

export function workoutFromApi(row: ApiWorkoutRow): WorkoutRecord {
  return { id: row.id, date: row.date, updatedAt: row.updated_at, deletedAt: row.deleted_at }
}

export function setToApi(row: SetRecord): ApiSetRow {
  return {
    id: row.id,
    workout_id: row.workoutId,
    exercise_id: row.exerciseId,
    exercise_order: row.exerciseOrder,
    set_number: row.setNumber,
    reps: row.reps,
    weight_kg: roundWeight(row.weightKg),
    updated_at: row.updatedAt,
    deleted_at: row.deletedAt,
  }
}

export function setFromApi(row: ApiSetRow): SetRecord {
  return {
    id: row.id,
    workoutId: row.workout_id,
    exerciseId: row.exercise_id,
    exerciseOrder: row.exercise_order,
    setNumber: row.set_number,
    reps: row.reps,
    weightKg: roundWeight(Number(row.weight_kg)),
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }
}

export interface LocalChanges {
  exercises: ExerciseRecord[]
  workouts: WorkoutRecord[]
  sets: SetRecord[]
}

export interface SyncRequest {
  cursor: string | null
  changes: LocalChanges
}

export interface Rejected {
  entity: EntityName
  id: string | null
  code: RejectionCode
}

export interface SyncResponse {
  cursor: string
  changes: LocalChanges
  rejected: Rejected[]
  hasMore: boolean
}

export function changesToApi(changes: LocalChanges): ApiChanges {
  return {
    exercises: changes.exercises.map(exerciseToApi),
    workouts: changes.workouts.map(workoutToApi),
    sets: changes.sets.map(setToApi),
  }
}

export function changesFromApi(
  changes: ApiChanges,
  normalize: (name: string) => string,
): LocalChanges {
  return {
    exercises: changes.exercises.map((row) => exerciseFromApi(row, normalize)),
    workouts: changes.workouts.map(workoutFromApi),
    sets: changes.sets.map(setFromApi),
  }
}

export function syncRequestToApi(request: SyncRequest): ApiSyncRequest {
  return { cursor: request.cursor, changes: changesToApi(request.changes) }
}

export function syncResponseFromApi(
  response: ApiSyncResponse,
  normalize: (name: string) => string,
): SyncResponse {
  return {
    cursor: response.cursor,
    changes: changesFromApi(response.changes, normalize),
    rejected: response.rejected.map((r: ApiRejected) => ({ ...r })),
    hasMore: response.has_more,
  }
}
