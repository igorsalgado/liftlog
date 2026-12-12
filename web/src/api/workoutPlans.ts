import { requestJson } from './client'
import type { Category } from '@/domain/categories'

export interface PlanTarget {
  sets: number
  reps_min: number
  reps_max: number
  weight_kg?: number | null
}

export interface PlanExercise {
  name: string
  category: Category
  target?: PlanTarget | null
}

export interface PlanContent {
  name: string
  note?: string | null
  exercises: PlanExercise[]
}

export interface WorkoutPlan {
  id: string
  status: 'draft' | 'planned' | 'completed' | 'discarded'
  source: 'ai'
  schema_version: 1
  payload: PlanContent
  suggested_date: string | null
  planned_date: string | null
  workout_id: string | null
  created_at: string
  completed_at: string | null
  revision: number
}

export interface WorkoutCompletion {
  completed_at: string | null
}

export interface CompletionEvidence {
  workout_id: string
  set_ids: string[]
}

export function listWorkoutPlans(expectedUser: string, signal?: AbortSignal) {
  return requestJson<WorkoutPlan[]>('/workout-plans', { expectedUser, signal })
}

export function decideWorkoutPlan(
  expectedUser: string,
  id: string,
  decision: 'accept' | 'discard' | 'complete',
  body: { revision: number; planned_date?: string; payload?: PlanContent } & Partial<CompletionEvidence>,
  signal?: AbortSignal,
) {
  return requestJson<WorkoutPlan>(`/workout-plans/${id}/${decision}`, {
    method: 'POST', body, expectedUser, signal,
  })
}

export function readWorkoutCompletion(expectedUser: string, id: string, signal?: AbortSignal) {
  return requestJson<WorkoutCompletion>(`/workouts/${id}/completion`, { expectedUser, signal })
}

export function completeWorkout(expectedUser: string, { workout_id, set_ids }: CompletionEvidence, signal?: AbortSignal) {
  return requestJson<WorkoutCompletion>(`/workouts/${workout_id}/complete`, {
    method: 'POST', body: { set_ids }, expectedUser, signal,
  })
}
