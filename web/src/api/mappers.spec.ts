import { describe, expect, it } from 'vitest'
import type { ExerciseRecord, SetRecord, WorkoutRecord } from '@/db/types'
import {
  exerciseFromApi,
  exerciseToApi,
  roundWeight,
  setFromApi,
  setToApi,
  syncRequestToApi,
  syncResponseFromApi,
  workoutFromApi,
  workoutToApi,
} from './mappers'
import type { ApiSyncResponse } from './types'

// Stand-in for the domain normalize (B-13); only used to fill `nameNorm`.
const normalize = (name: string) => name.trim().toLowerCase()

const exercise: ExerciseRecord = {
  id: '0f6b9a3e-7a64-5b0d-9c4e-1b2a3c4d5e6f',
  name: 'Supino reto',
  nameNorm: 'supino reto',
  category: 'peito',
  updatedAt: '2026-12-07T21:15:03.120Z',
  deletedAt: null,
}
const workout: WorkoutRecord = {
  id: '1a2b3c4d-5e6f-5a7b-8c9d-0e1f2a3b4c5d',
  date: '2026-12-07',
  updatedAt: '2026-12-07T21:15:03.120Z',
  deletedAt: '2026-12-07T22:00:00.000Z',
}
const set: SetRecord = {
  id: 'c0ffee00-1234-4abc-8def-0123456789ab',
  workoutId: workout.id,
  exerciseId: exercise.id,
  exerciseOrder: 0,
  setNumber: 1,
  reps: 12,
  weightKg: 20.25,
  updatedAt: '2026-12-07T21:15:03.120Z',
  deletedAt: null,
}

describe('row mappers', () => {
  it('maps exercises to snake_case without name_norm', () => {
    expect(exerciseToApi(exercise)).toEqual({
      id: exercise.id,
      name: 'Supino reto',
      category: 'peito',
      updated_at: '2026-12-07T21:15:03.120Z',
      deleted_at: null,
    })
  })

  it('maps sets to the SetRow schema', () => {
    expect(setToApi(set)).toEqual({
      id: set.id,
      workout_id: workout.id,
      exercise_id: exercise.id,
      exercise_order: 0,
      set_number: 1,
      reps: 12,
      weight_kg: 20.25,
      updated_at: '2026-12-07T21:15:03.120Z',
      deleted_at: null,
    })
  })

  it('round-trips every entity', () => {
    expect(exerciseFromApi(exerciseToApi(exercise), normalize)).toEqual(exercise)
    expect(workoutFromApi(workoutToApi(workout))).toEqual(workout)
    expect(setFromApi(setToApi(set))).toEqual(set)
  })

  it('fills nameNorm with the injected normalize', () => {
    const row = { ...exerciseToApi(exercise), name: '  Supino Reto ' }
    expect(exerciseFromApi(row, normalize).nameNorm).toBe('supino reto')
  })
})

describe('weight_kg', () => {
  it('is a JSON number with at most 2 decimals', () => {
    const json = JSON.stringify(setToApi({ ...set, weightKg: 0.1 + 0.2 }))
    expect(json).toContain('"weight_kg":0.3,')
    expect(setToApi({ ...set, weightKg: 1.005 }).weight_kg).toBe(1.01)
    expect(setToApi({ ...set, weightKg: 30 }).weight_kg).toBe(30)
  })

  it('rounds half up and rejects non-finite values', () => {
    expect(roundWeight(42.125)).toBe(42.13)
    expect(roundWeight(999.99)).toBe(999.99)
    expect(() => roundWeight(Number.NaN)).toThrow(RangeError)
  })
})

describe('sync payloads', () => {
  it('builds the POST /sync body', () => {
    expect(
      syncRequestToApi({ cursor: null, changes: { exercises: [exercise], workouts: [workout], sets: [set] } }),
    ).toEqual({
      cursor: null,
      changes: {
        exercises: [exerciseToApi(exercise)],
        workouts: [workoutToApi(workout)],
        sets: [setToApi(set)],
      },
    })
  })

  it('reads the POST /sync response', () => {
    const response: ApiSyncResponse = {
      cursor: '2026-12-07T21:15:03.120456Z',
      changes: {
        exercises: [exerciseToApi(exercise)],
        workouts: [workoutToApi(workout)],
        sets: [setToApi(set)],
      },
      rejected: [{ entity: 'sets', id: null, code: 'validation_error' }],
      has_more: true,
    }
    expect(syncResponseFromApi(response, normalize)).toEqual({
      cursor: '2026-12-07T21:15:03.120456Z',
      changes: { exercises: [exercise], workouts: [workout], sets: [set] },
      rejected: [{ entity: 'sets', id: null, code: 'validation_error' }],
      hasMore: true,
    })
  })
})
