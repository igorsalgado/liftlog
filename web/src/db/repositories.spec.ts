// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './dexie'
import {
  type SaveExerciseInput,
  deleteSets,
  getMeta,
  history,
  listDay,
  records,
  removeExerciseFromDay,
  saveExercise,
  setMeta,
} from './repositories'

// Ids are opaque here: the domain layer (B-13) computes the real UUIDv5/v4 values.
const SUPINO = { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' as const }
const ROSCA = { id: 'ex-rosca', name: 'Rosca direta', nameNorm: 'rosca direta', category: 'biceps' as const }
const DAY1 = { id: 'wk-2026-12-06', date: '2026-12-06' }
const DAY2 = { id: 'wk-2026-12-07', date: '2026-12-07' }
const T1 = '2026-12-07T10:00:00.000Z'
const T2 = '2026-12-07T10:05:00.000Z'

function card(overrides: Partial<SaveExerciseInput> = {}): SaveExerciseInput {
  return {
    exercise: SUPINO,
    workout: DAY2,
    exerciseOrder: 0,
    sets: [
      { id: 's1', setNumber: 1, reps: 12, weightKg: 20 },
      { id: 's2', setNumber: 2, reps: 10, weightKg: 30 },
    ],
    now: T1,
    ...overrides,
  }
}

const outbox = async () =>
  (await db.outbox.orderBy('seq').toArray()).map((e) => `${e.entity}:${e.entityId}`)

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('saveExercise', () => {
  it('writes exercise, workout and sets and queues every row', async () => {
    await saveExercise(card())

    expect(await db.exercises.get(SUPINO.id)).toEqual({ ...SUPINO, updatedAt: T1, deletedAt: null })
    expect(await db.workouts.get(DAY2.id)).toEqual({ ...DAY2, updatedAt: T1, deletedAt: null })
    expect(await db.sets.get('s2')).toEqual({
      id: 's2',
      workoutId: DAY2.id,
      exerciseId: SUPINO.id,
      exerciseOrder: 0,
      setNumber: 2,
      reps: 10,
      weightKg: 30,
      updatedAt: T1,
      deletedAt: null,
    })
    expect(await outbox()).toEqual([
      'exercises:ex-supino',
      'workouts:wk-2026-12-07',
      'sets:s1',
      'sets:s2',
    ])
  })

  it('does not rewrite an unchanged exercise or workout', async () => {
    await saveExercise(card())
    await db.outbox.clear()
    await saveExercise(card({ exerciseOrder: 1, exercise: SUPINO, sets: [{ id: 's9', setNumber: 1, reps: 8, weightKg: 40 }], now: T2 }))

    expect((await db.exercises.get(SUPINO.id))?.updatedAt).toBe(T1)
    expect((await db.workouts.get(DAY2.id))?.updatedAt).toBe(T1)
    expect(await outbox()).toEqual(['sets:s9'])
  })

  it('updates the category of an existing exercise', async () => {
    await saveExercise(card())
    await saveExercise(card({ exercise: { ...SUPINO, category: 'ombro' }, now: T2 }))
    expect(await db.exercises.get(SUPINO.id)).toMatchObject({ category: 'ombro', updatedAt: T2 })
  })

  it('editing overwrites the slot and soft-deletes removed sets', async () => {
    await saveExercise(card())
    await db.outbox.clear()
    await saveExercise(card({ sets: [{ id: 's1', setNumber: 1, reps: 15, weightKg: 22.5 }], now: T2 }))

    expect(await db.sets.get('s1')).toMatchObject({ reps: 15, weightKg: 22.5, updatedAt: T2, deletedAt: null })
    expect(await db.sets.get('s2')).toMatchObject({ updatedAt: T2, deletedAt: T2 })
    expect(await outbox()).toEqual(['sets:s2', 'sets:s1'])
  })

  it('revives a deleted workout', async () => {
    await saveExercise(card())
    await db.workouts.update(DAY2.id, { deletedAt: T1 })
    await saveExercise(card({ now: T2 }))
    expect(await db.workouts.get(DAY2.id)).toMatchObject({ deletedAt: null, updatedAt: T2 })
  })
})

describe('soft delete', () => {
  it('deleteSets marks deletedAt/updatedAt and queues', async () => {
    await saveExercise(card())
    await db.outbox.clear()
    await deleteSets(['s1', 'missing'], T2)

    expect(await db.sets.get('s1')).toMatchObject({ deletedAt: T2, updatedAt: T2 })
    expect(await db.sets.count()).toBe(2)
    expect(await outbox()).toEqual(['sets:s1'])
  })

  it('removeExerciseFromDay deletes only the active sets of that slot', async () => {
    await saveExercise(card())
    await saveExercise(card({ exercise: ROSCA, exerciseOrder: 1, sets: [{ id: 'r1', setNumber: 1, reps: 10, weightKg: 12 }] }))
    await db.outbox.clear()
    await removeExerciseFromDay(DAY2.id, 0, T2)

    expect((await db.sets.get('s1'))?.deletedAt).toBe(T2)
    expect((await db.sets.get('s2'))?.deletedAt).toBe(T2)
    expect((await db.sets.get('r1'))?.deletedAt).toBeNull()
    expect(await outbox()).toEqual(['sets:s1', 'sets:s2'])
  })
})

describe('listDay', () => {
  it('groups active sets by exercise slot, ordered', async () => {
    await saveExercise(card({ exercise: ROSCA, exerciseOrder: 1, sets: [
      { id: 'r2', setNumber: 2, reps: 8, weightKg: 14 },
      { id: 'r1', setNumber: 1, reps: 10, weightKg: 12 },
    ] }))
    await saveExercise(card())
    await deleteSets(['s2'], T2)

    const day = await listDay(DAY2.id)
    expect(day?.workout.date).toBe('2026-12-07')
    expect(day?.exercises.map((e) => [e.exerciseOrder, e.exercise.name, e.sets.map((s) => s.id)])).toEqual([
      [0, 'Supino reto', ['s1']],
      [1, 'Rosca direta', ['r1', 'r2']],
    ])
  })

  it('returns null for an unknown or empty workout', async () => {
    expect(await listDay('nope')).toBeNull()
    await saveExercise(card())
    await deleteSets(['s1', 's2'], T2)
    expect(await listDay(DAY2.id)).toBeNull()
  })

  it('hides sets of deleted exercises', async () => {
    await saveExercise(card())
    await db.exercises.update(SUPINO.id, { deletedAt: T2 })
    expect(await listDay(DAY2.id)).toBeNull()
  })
})

describe('history', () => {
  beforeEach(async () => {
    await saveExercise(card({ workout: DAY1, sets: [{ id: 'a1', setNumber: 1, reps: 10, weightKg: 25 }] }))
    await saveExercise(card())
    await saveExercise(card({ workout: { id: 'wk-2026-12-05', date: '2026-12-05' }, sets: [] }))
  })

  it('lists days most recent first and omits days without active sets', async () => {
    const days = await history()
    expect(days.map((d) => d.workout.date)).toEqual(['2026-12-07', '2026-12-06'])
  })

  it('filters by an inclusive date range', async () => {
    expect((await history({ from: '2026-12-07' })).map((d) => d.workout.date)).toEqual(['2026-12-07'])
    expect((await history({ to: '2026-12-06' })).map((d) => d.workout.date)).toEqual(['2026-12-06'])
    expect((await history({ from: '2026-12-06', to: '2026-12-06' })).length).toBe(1)
    expect(await history({ from: '2026-12-08' })).toEqual([])
  })

  it('skips deleted workouts', async () => {
    await db.workouts.update(DAY1.id, { deletedAt: T2 })
    expect((await history()).map((d) => d.workout.date)).toEqual(['2026-12-07'])
  })
})

describe('records', () => {
  it('returns raw active sets with exercise and workout date', async () => {
    await saveExercise(card({ workout: DAY1, sets: [{ id: 'a1', setNumber: 1, reps: 10, weightKg: 25.5 }] }))
    await saveExercise(card())
    await saveExercise(card({ exercise: ROSCA, exerciseOrder: 1, sets: [{ id: 'r1', setNumber: 1, reps: 10, weightKg: 12 }] }))
    await deleteSets(['s2'], T2)

    const rows = (await records()).sort((a, b) => a.setId.localeCompare(b.setId))
    expect(rows).toEqual([
      { setId: 'a1', exerciseId: SUPINO.id, name: 'Supino reto', nameNorm: 'supino reto', category: 'peito', weightKg: 25.5, reps: 10, date: '2026-12-06' },
      { setId: 'r1', exerciseId: ROSCA.id, name: 'Rosca direta', nameNorm: 'rosca direta', category: 'biceps', weightKg: 12, reps: 10, date: '2026-12-07' },
      { setId: 's1', exerciseId: SUPINO.id, name: 'Supino reto', nameNorm: 'supino reto', category: 'peito', weightKg: 20, reps: 12, date: '2026-12-07' },
    ])
  })

  it('excludes sets of deleted exercises and workouts', async () => {
    await saveExercise(card({ workout: DAY1, sets: [{ id: 'a1', setNumber: 1, reps: 10, weightKg: 25 }] }))
    await saveExercise(card({ exercise: ROSCA }))
    await db.workouts.update(DAY1.id, { deletedAt: T2 })
    await db.exercises.update(ROSCA.id, { deletedAt: T2 })
    expect(await records()).toEqual([])
  })
})

describe('meta', () => {
  it('stores and reads values by key', async () => {
    expect(await getMeta('cursor')).toBeUndefined()
    await setMeta('cursor', '2026-12-07T21:15:03.120456Z')
    expect(await getMeta<string>('cursor')).toBe('2026-12-07T21:15:03.120456Z')
  })
})
