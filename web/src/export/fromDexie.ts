/**
 * Adapter from the local Dexie rows to the input of `renderExport` (docs/EXPORT.md):
 * the workouts of the period and every active set up to `today` (the RP of a day needs
 * the earlier days). Works offline.
 */
import { history, records } from '@/db/repositories'
import type { DayView } from '@/db/types'
import type { SetFact } from '@/domain/records'
import type { WorkoutView } from '@/domain/workouts'
import { periodStart, type ExportDays } from './markdown'

export interface ExportInput {
  workouts: WorkoutView[]
  facts: SetFact[]
}

/** Local calendar date of `now`, `YYYY-MM-DD` (the device's time zone). */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function toWorkoutView(day: DayView): WorkoutView {
  return {
    id: day.workout.id,
    date: day.workout.date,
    exercises: day.exercises.map((slot) => ({
      exerciseId: slot.exercise.id,
      name: slot.exercise.name,
      category: slot.exercise.category,
      sets: slot.sets.map((s) => ({ setNumber: s.setNumber, reps: s.reps, weightKg: s.weightKg })),
    })),
  }
}

export async function loadExportInput(today: string, days: ExportDays): Promise<ExportInput> {
  const [period, candidates] = await Promise.all([
    history({ from: periodStart(today, days), to: today }),
    records(),
  ])
  const facts = candidates
    .filter((c) => c.date <= today)
    .map(
      (c): SetFact => ({
        id: c.setId,
        exerciseId: c.exerciseId,
        date: c.date,
        // Dexie keeps no creation time; the set id breaks ties between equal sets of a day,
        // which render the same text anyway.
        createdAt: '',
        reps: c.reps,
        weightKg: c.weightKg,
      }),
    )
  return { workouts: period.map(toWorkoutView), facts }
}
