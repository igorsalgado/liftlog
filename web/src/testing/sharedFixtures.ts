/**
 * Test-only loader of `shared/fixtures/` (rule 4: front and back pass the same fixtures).
 * Mirror of `backend/tests/workout_fixtures.py`:
 * - exercise order = index in the workout; set number = index + 1;
 * - exercise and workout IDs come from `domain/ids` (deterministic, per user);
 * - `createdAt` grows in fixture order (workout, exercise, set), so "the oldest" is defined.
 *
 * In the container `web/` is `/app` and `shared/` is `/shared`, so the relative path below
 * works both there and on the host.
 */
import { readFileSync } from 'node:fs'
import { v5 as uuidv5 } from 'uuid'
import { isCategory } from '@/domain/categories'
import { exerciseId, NS_WORKOUT, workoutId } from '@/domain/ids'
import type { SetFact } from '@/domain/records'
import type { WorkoutView } from '@/domain/workouts'

export const FIXTURES_DIR = new URL('../../../shared/fixtures/', import.meta.url)

const BASE_TIME_MS = Date.UTC(2026, 11, 1, 8, 0, 0)

export function readFixtureBytes(name: string): Buffer {
  return readFileSync(new URL(name, FIXTURES_DIR))
}

export function readFixtureJson<T>(name: string): T {
  return JSON.parse(readFixtureBytes(name).toString('utf-8')) as T
}

interface WorkoutsFixture {
  workouts: {
    date: string
    exercises: { name: string; category: string; sets: [number, number][] }[]
  }[]
}

export interface LoadedWorkouts {
  workouts: WorkoutView[]
  facts: SetFact[]
}

export function loadWorkoutsFixture(name: string, userId: string): LoadedWorkouts {
  const fixture = readFixtureJson<WorkoutsFixture>(name)
  const workouts: WorkoutView[] = []
  const facts: SetFact[] = []
  let tick = 0
  for (const workout of fixture.workouts) {
    const view: WorkoutView = { id: workoutId(userId, workout.date), date: workout.date, exercises: [] }
    workout.exercises.forEach((exercise, order) => {
      if (!isCategory(exercise.category)) throw new Error(`bad category ${exercise.category}`)
      const eid = exerciseId(userId, exercise.name)
      view.exercises.push({
        exerciseId: eid,
        name: exercise.name,
        category: exercise.category,
        sets: exercise.sets.map(([reps, weightKg], index) => ({
          setNumber: index + 1,
          reps,
          weightKg,
        })),
      })
      exercise.sets.forEach(([reps, weightKg], index) => {
        tick += 1
        facts.push({
          id: uuidv5(`set:${userId}:${workout.date}:${order}:${index + 1}`, NS_WORKOUT),
          exerciseId: eid,
          date: workout.date,
          createdAt: new Date(BASE_TIME_MS + tick * 1000).toISOString(),
          reps,
          weightKg,
        })
      })
    })
    workouts.push(view)
  }
  return { workouts, facts }
}
