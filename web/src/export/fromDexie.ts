/**
 * Adapter from the local Dexie rows to the input of `renderExport` (docs/EXPORT.md):
 * Workouts in the period and active sets up to `today` for the exercises in those workouts.
 * Earlier days provide the baseline for personal records. Works offline.
 */
import { history, readRecordCandidates } from '@/db/repositories'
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
  const period = await history({ from: periodStart(today, days), to: today })
  if (period.length === 0) return { workouts: [], facts: [] }
  const exerciseIds = new Set(period.flatMap((day) => day.exercises.map((slot) => slot.exercise.id)))
  const facts: SetFact[] = []
  for (const c of await readRecordCandidates([...exerciseIds])) {
    if (c.date > today) continue
    facts.push({
      id: c.setId,
      exerciseId: c.exerciseId,
      date: c.date,
      // Equal sets render the same text, so the set ID is enough for the final tie-break.
      createdAt: '',
      reps: c.reps,
      weightKg: c.weightKg,
    })
  }
  return { workouts: period.map(toWorkoutView), facts }
}
