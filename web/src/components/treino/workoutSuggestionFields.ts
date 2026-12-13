import type { PlanExercise } from '@/api/workoutPlans'
import { parseWeight, weightText } from './format'

export interface ExerciseReview {
  item: PlanExercise
  enabled: boolean
  sets: number
  repsMin: number
  repsMax: number
  weight: string
}

export function reviewExercise(item: PlanExercise): ExerciseReview {
  return {
    item, enabled: Boolean(item.target), sets: item.target?.sets ?? 3,
    repsMin: item.target?.reps_min ?? 8, repsMax: item.target?.reps_max ?? 8,
    weight: item.target?.weight_kg == null ? '' : weightText(item.target.weight_kg),
  }
}

export function editedExercise(row: ExerciseReview): PlanExercise {
  if (!row.enabled) return { ...row.item, target: null }
  const { sets, repsMin, repsMax, weight } = row
  if (![sets, repsMin, repsMax].every(Number.isInteger)
    || sets < 1 || sets > 10 || repsMin < 1 || repsMax > 999 || repsMin > repsMax) {
    throw new Error(`Confira as séries e a faixa de repetições de ${row.item.name}.`)
  }
  const kg = weight.trim() === '' ? null : parseWeight(weight)
  if (kg === null && weight.trim() !== '') throw new Error(`Informe uma carga válida em ${row.item.name}.`)
  return { ...row.item, target: { sets, reps_min: repsMin, reps_max: repsMax, weight_kg: kg } }
}
