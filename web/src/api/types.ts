// Wire format of /api/v1 (snake_case), as in docs/API.md.
import type { Category, EntityName } from '@/db/types'

export interface ApiExerciseRow {
  id: string
  name: string
  category: Category
  updated_at: string
  deleted_at: string | null
}

export interface ApiWorkoutRow {
  id: string
  date: string
  updated_at: string
  deleted_at: string | null
}

export interface ApiSetRow {
  id: string
  workout_id: string
  exercise_id: string
  exercise_order: number
  set_number: number
  reps: number
  weight_kg: number
  updated_at: string
  deleted_at: string | null
}

export interface ApiChanges {
  exercises: ApiExerciseRow[]
  workouts: ApiWorkoutRow[]
  sets: ApiSetRow[]
}

export interface ApiSyncRequest {
  cursor: string | null
  changes: ApiChanges
}

export type RejectionCode = 'validation_error' | 'invalid_id' | 'foreign_owner'

export interface ApiRejected {
  entity: EntityName
  id: string | null
  code: RejectionCode
}

export interface ApiSyncResponse {
  cursor: string
  changes: ApiChanges
  rejected: ApiRejected[]
  has_more: boolean
}

export interface ApiErrorBody {
  detail: string
  code: string
  errors?: Array<{ field: string; code: string }>
}
