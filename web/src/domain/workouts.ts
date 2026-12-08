/**
 * Read model of a workout, as the history and the export see it. Mirror of the views in
 * `backend/app/services/workouts.py` (only active sets of active exercises).
 */
import type { Category } from './categories'

export interface SetView {
  setNumber: number
  reps: number
  weightKg: number
}

export interface ExerciseView {
  exerciseId: string
  name: string
  /** The exercise's current category. */
  category: Category
  /** Sorted by `setNumber`. */
  sets: SetView[]
}

export interface WorkoutView {
  id: string
  /** Local workout date, `YYYY-MM-DD`. */
  date: string
  /** Sorted by `exerciseOrder`. */
  exercises: ExerciseView[]
}
