// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, workoutId } from '@/domain/ids'
import { bump, HistoryExerciseNameError, removeExerciseSets, restoreSets, updateExerciseSets } from './editSets'
import { db } from './dexie'
import { registerSet } from './plan'
import { history, listDay, saveExercise } from './repositories'
import type { SetRecord } from './types'

const USER = 'u1'
const DATE = '2026-12-01'
const WID = workoutId(USER, DATE)
const SEED_AT = '2026-12-01T10:00:00.000Z'
const NOW = '2026-12-07T12:00:00.000Z'
const SUPINO = {
  id: exerciseId(USER, 'Supino reto'),
  name: 'Supino reto',
  nameNorm: 'supino reto',
  category: 'peito' as const,
}
const CRUCIFIXO = {
  id: exerciseId(USER, 'Crucifixo'),
  name: 'Crucifixo',
  nameNorm: 'crucifixo',
  category: 'peito' as const,
}

async function seedSlot(
  exercise: typeof SUPINO,
  order: number,
  sets: [number, number][] = [
    [12, 20],
    [10, 20],
    [8, 22.5],
  ],
  prefix = 's',
) {
  await saveExercise({
    exercise,
    workout: { id: WID, date: DATE },
    exerciseOrder: order,
    sets: sets.map(([reps, weightKg], i) => ({
      id: `${prefix}${i + 1}`,
      setNumber: i + 1,
      reps,
      weightKg,
    })),
    now: SEED_AT,
  })
}

const get = async (id: string) => (await db.sets.get(id)) as SetRecord
const outboxIds = async () => (await db.outbox.toArray()).map((e) => `${e.entity}:${e.entityId}`)
const active = async (order = 0) =>
  (await db.sets.where('[workoutId+exerciseOrder]').equals([WID, order]).toArray())
    .filter((s) => s.deletedAt === null)
    .sort((a, b) => a.setNumber - b.setNumber)

beforeEach(async () => {
  await db.delete()
  await db.open()
  await seedSlot(SUPINO, 0)
  await db.outbox.clear() // only look at what the edits queue
})

describe('bump (A4.4)', () => {
  it('is now when now is later than previous + 1 ms', () => {
    expect(bump('2026-12-01T10:00:00.000Z', '2026-12-01T10:00:05.000Z')).toBe('2026-12-01T10:00:05.000Z')
  })

  it('is previous + 1 ms when now is equal or earlier (same millisecond, clock skew)', () => {
    expect(bump('2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')).toBe('2026-12-01T10:00:00.001Z')
    expect(bump('2026-12-01T10:00:00.000Z', '2026-11-30T00:00:00.000Z')).toBe('2026-12-01T10:00:00.001Z')
    expect(bump('2026-12-01T10:00:00.999Z', '2026-12-01T10:00:00.999Z')).toBe('2026-12-01T10:00:01.000Z')
  })

  it('falls back to now when the previous value is not a date, and defaults now to the clock', () => {
    expect(bump('garbage', NOW)).toBe(NOW)
    expect(Date.parse(bump('2020-01-01T00:00:00.000Z'))).toBeGreaterThan(Date.parse('2026-01-01'))
  })
})

describe('updateExerciseSets (A4.1)', () => {
  it('rewrites and queues only the sets that changed', async () => {
    const result = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [
        { id: 's1', reps: 12, weightKg: 20 }, // same values: untouched
        { id: 's2', reps: 10, weightKg: 25 },
      ],
      removeIds: [],
      now: NOW,
    })

    expect(result.emptied).toBe(false)
    expect(result.snapshot.map((s) => [s.id, s.weightKg])).toEqual([['s2', 20]])
    expect(await outboxIds()).toEqual(['sets:s2'])
    expect((await get('s1')).updatedAt).toBe(SEED_AT)
    expect(await get('s2')).toMatchObject({ weightKg: 25, updatedAt: NOW, deletedAt: null })
    expect((await get('s3')).updatedAt).toBe(SEED_AT)
  })

  it('renames one workout slot without changing its set IDs or the original catalog entry', async () => {
    const result = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [],
      removeIds: [],
      rename: { owner: USER, name: 'Supino com halteres' },
      now: NOW,
    })
    const id = exerciseId(USER, 'Supino com halteres')
    expect(await outboxIds()).toEqual([`exercises:${id}`, 'sets:s1', 'sets:s2', 'sets:s3'])
    expect((await listDay(WID))?.exercises[0].exercise).toMatchObject({
      id, name: 'Supino com halteres', category: 'peito',
    })
    expect((await active()).map((row) => [row.id, row.exerciseId, row.weightKg])).toEqual([
      ['s1', id, 20], ['s2', id, 20], ['s3', id, 22.5],
    ])
    expect((await db.exercises.get(SUPINO.id))?.name).toBe('Supino reto')
    await restoreSets(result.snapshot, NOW, result.titleUndo)
    expect((await listDay(WID))?.exercises[0].exercise.name).toBe('Supino reto')
  })

  it('corrects capitalization without reassigning sets and restores the previous spelling on undo', async () => {
    const result = await updateExerciseSets({
      workoutId: WID, exerciseOrder: 0, edits: [], removeIds: [], now: NOW,
      rename: { owner: USER, name: 'Supino Reto' },
    })
    expect(result.snapshot).toEqual([])
    expect(await outboxIds()).toEqual([`exercises:${SUPINO.id}`])
    expect((await db.exercises.get(SUPINO.id))?.name).toBe('Supino Reto')
    await restoreSets(result.snapshot, NOW, result.titleUndo)
    expect((await db.exercises.get(SUPINO.id))?.name).toBe('Supino reto')
  })

  it('blocks a name already used in another slot on the same day', async () => {
    await seedSlot(CRUCIFIXO, 1, [[10, 20]], 'c')
    await db.outbox.clear()
    await expect(updateExerciseSets({
      workoutId: WID, exerciseOrder: 0, edits: [], removeIds: [],
      rename: { owner: USER, name: 'Crucifixo' },
    })).rejects.toBeInstanceOf(HistoryExerciseNameError)
    expect(await outboxIds()).toEqual([])
    expect((await listDay(WID))?.exercises.map(({ exercise }) => exercise.name)).toEqual(['Supino reto', 'Crucifixo'])
  })

  it('does nothing when nothing changed', async () => {
    const result = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [{ id: 's1', reps: 12, weightKg: 20 }],
      removeIds: [],
      now: NOW,
    })
    expect(result.snapshot).toEqual([])
    expect(await db.outbox.count()).toBe(0)
  })

  it('writes a strictly increasing updatedAt even with a frozen clock', async () => {
    const seen = [SEED_AT]
    for (const weightKg of [21, 22, 23]) {
      await updateExerciseSets({
        workoutId: WID,
        exerciseOrder: 0,
        edits: [{ id: 's1', reps: 12, weightKg }],
        removeIds: [],
        now: SEED_AT, // the clock never moves
      })
      seen.push((await get('s1')).updatedAt)
    }
    expect(seen).toEqual([
      '2026-12-01T10:00:00.000Z',
      '2026-12-01T10:00:00.001Z',
      '2026-12-01T10:00:00.002Z',
      '2026-12-01T10:00:00.003Z',
    ])
  })

  it('soft-deletes a removed set: deletedAt equals the new updatedAt and the row stays', async () => {
    const result = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [],
      removeIds: ['s3'],
      now: NOW,
    })
    const removed = await get('s3')
    expect(removed).toMatchObject({ updatedAt: NOW, deletedAt: NOW })
    expect(result.emptied).toBe(false)
    expect(await outboxIds()).toEqual(['sets:s3'])
    expect(await db.sets.count()).toBe(3)
  })

  it('renumbers the following sets after removing one from the middle', async () => {
    await updateExerciseSets({ workoutId: WID, exerciseOrder: 0, edits: [], removeIds: ['s1'], now: NOW })

    const rows = await active()
    expect(rows.map((s) => [s.id, s.setNumber])).toEqual([
      ['s2', 1],
      ['s3', 2],
    ])
    // The removed one plus both renumbered sets are queued, each with a newer updatedAt.
    expect((await outboxIds()).sort()).toEqual(['sets:s1', 'sets:s2', 'sets:s3'])
    for (const s of rows) expect(s.updatedAt).toBe(NOW)
  })

  it('renumbers only what moved when the last set is removed', async () => {
    await updateExerciseSets({ workoutId: WID, exerciseOrder: 0, edits: [], removeIds: ['s3'], now: NOW })
    expect((await active()).map((s) => s.setNumber)).toEqual([1, 2])
    expect(await outboxIds()).toEqual(['sets:s3'])
  })

  it('combines an edit with a removal in one pass', async () => {
    await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [{ id: 's3', reps: 9, weightKg: 24 }],
      removeIds: ['s2'],
      now: NOW,
    })
    const rows = await active()
    expect(rows.map((s) => [s.id, s.setNumber, s.reps, s.weightKg])).toEqual([
      ['s1', 1, 12, 20],
      ['s3', 2, 9, 24],
    ])
    expect((await outboxIds()).sort()).toEqual(['sets:s2', 'sets:s3'])
  })

  it('reports emptied when every set is removed', async () => {
    const result = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [],
      removeIds: ['s1', 's2', 's3'],
      now: NOW,
    })
    expect(result.emptied).toBe(true)
    expect(result.snapshot).toHaveLength(3)
    expect(await active()).toEqual([])
  })

  it('never touches the workouts row, nor the exercises row, nor queues them', async () => {
    const workoutBefore = await db.workouts.get(WID)
    const exerciseBefore = await db.exercises.get(SUPINO.id)
    await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [],
      removeIds: ['s1', 's2', 's3'],
      now: NOW,
    })
    expect(await db.workouts.get(WID)).toEqual(workoutBefore)
    expect(await db.exercises.get(SUPINO.id)).toEqual(exerciseBefore)
    expect((await outboxIds()).every((e) => e.startsWith('sets:'))).toBe(true)
  })

  it('leaves the other slots of the day alone', async () => {
    await seedSlot(CRUCIFIXO, 1, [[10, 15]], 'c')
    await db.outbox.clear()
    await updateExerciseSets({ workoutId: WID, exerciseOrder: 0, edits: [], removeIds: ['s1'], now: NOW })
    expect((await get('c1')).updatedAt).toBe(SEED_AT)
    expect(await active(1)).toHaveLength(1)
  })

  it.each([
    ['reps 0', { reps: 0, weightKg: 20 }, 'invalid_reps'],
    ['reps 1000', { reps: 1000, weightKg: 20 }, 'invalid_reps'],
    ['fractional reps', { reps: 1.5, weightKg: 20 }, 'invalid_reps'],
    ['negative weight', { reps: 10, weightKg: -1 }, 'invalid_weight'],
    ['weight above 999,99', { reps: 10, weightKg: 1000 }, 'invalid_weight'],
    ['three decimals', { reps: 10, weightKg: 20.123 }, 'invalid_weight'],
    ['NaN weight', { reps: 10, weightKg: Number.NaN }, 'invalid_weight'],
  ])('rejects %s and writes nothing, not even the valid edits of the same call', async (_n, bad, code) => {
    await expect(
      updateExerciseSets({
        workoutId: WID,
        exerciseOrder: 0,
        edits: [
          { id: 's1', reps: 11, weightKg: 21 },
          { id: 's2', ...bad },
        ],
        removeIds: ['s3'],
        now: NOW,
      }),
    ).rejects.toMatchObject({ name: 'PlanError', code })
    expect(await db.outbox.count()).toBe(0)
    expect((await get('s1')).reps).toBe(12)
    expect((await get('s3')).deletedAt).toBeNull()
  })

  it('accepts the limits: 1 and 999 reps, 0 and 999,99 kg', async () => {
    await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [
        { id: 's1', reps: 1, weightKg: 0 },
        { id: 's2', reps: 999, weightKg: 999.99 },
      ],
      removeIds: [],
      now: NOW,
    })
    expect(await get('s1')).toMatchObject({ reps: 1, weightKg: 0 })
    expect(await get('s2')).toMatchObject({ reps: 999, weightKg: 999.99 })
  })

  it('a removed set no longer shows in the day, but the workout stays so a later set is visible', async () => {
    await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [],
      removeIds: ['s1', 's2', 's3'],
      now: NOW,
    })
    expect(await listDay(WID)).toBeNull()
    expect(await history()).toEqual([])

    await registerSet({
      userId: USER,
      date: DATE,
      item: { exerciseOrder: 0, name: 'Supino reto', category: 'peito' },
      reps: 10,
      weightKg: 30,
    })
    const day = await listDay(WID)
    expect(day?.exercises[0].sets.map((s) => s.weightKg)).toEqual([30])
    expect(await history()).toHaveLength(1)
  })
})

describe('removeExerciseSets (A4.2)', () => {
  it('soft-deletes every active set of the slot and returns the snapshot', async () => {
    await seedSlot(CRUCIFIXO, 1, [[10, 15]], 'c')
    await db.outbox.clear()
    const snapshot = await removeExerciseSets(WID, 0, NOW)

    expect(snapshot.map((s) => s.id)).toEqual(['s1', 's2', 's3'])
    expect(snapshot.every((s) => s.deletedAt === null && s.updatedAt === SEED_AT)).toBe(true)
    for (const id of ['s1', 's2', 's3']) {
      expect(await get(id)).toMatchObject({ updatedAt: NOW, deletedAt: NOW })
    }
    expect((await outboxIds()).sort()).toEqual(['sets:s1', 'sets:s2', 'sets:s3'])
    expect(await active(1)).toHaveLength(1)
    expect(await db.exercises.get(SUPINO.id)).toMatchObject({ deletedAt: null })
    expect(await db.workouts.get(WID)).toMatchObject({ deletedAt: null, updatedAt: SEED_AT })
  })

  it('ignores sets that were already deleted and bumps a frozen clock', async () => {
    await removeExerciseSets(WID, 0, SEED_AT)
    expect((await get('s1')).updatedAt).toBe('2026-12-01T10:00:00.001Z')
    expect(await removeExerciseSets(WID, 0, SEED_AT)).toEqual([])
  })
})

describe('restoreSets (A4.3)', () => {
  it('brings back values, setNumber and deletedAt with a newer updatedAt', async () => {
    const { snapshot } = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [{ id: 's3', reps: 5, weightKg: 40 }],
      removeIds: ['s1'],
      now: NOW,
    })
    await db.outbox.clear()

    await restoreSets(snapshot, NOW)

    const rows = await active()
    expect(rows.map((s) => [s.id, s.setNumber, s.reps, s.weightKg])).toEqual([
      ['s1', 1, 12, 20],
      ['s2', 2, 10, 20],
      ['s3', 3, 8, 22.5],
    ])
    for (const s of rows.filter((r) => r.id !== 's2')) {
      expect(Date.parse(s.updatedAt)).toBeGreaterThan(Date.parse(NOW))
    }
    expect((await get('s1')).deletedAt).toBeNull()
    expect((await outboxIds()).sort()).toEqual(['sets:s1', 'sets:s2', 'sets:s3'])
  })

  it('undo in the same millisecond still gets a strictly greater updatedAt', async () => {
    const { snapshot } = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [{ id: 's1', reps: 12, weightKg: 99 }],
      removeIds: [],
      now: NOW,
    })
    const edited = (await get('s1')).updatedAt
    await restoreSets(snapshot, NOW)
    const restored = await get('s1')
    expect(restored.weightKg).toBe(20)
    expect(Date.parse(restored.updatedAt)).toBeGreaterThan(Date.parse(edited))
  })

  it('restores a removed exercise (everything soft-deleted)', async () => {
    const snapshot = await removeExerciseSets(WID, 0, NOW)
    await restoreSets(snapshot, NOW)
    expect(await active()).toHaveLength(3)
    expect((await listDay(WID))?.exercises).toHaveLength(1)
  })

  it('is idempotent in content: restoring twice leaves the same values', async () => {
    const { snapshot } = await updateExerciseSets({
      workoutId: WID,
      exerciseOrder: 0,
      edits: [{ id: 's2', reps: 1, weightKg: 1 }],
      removeIds: [],
      now: NOW,
    })
    await restoreSets(snapshot, NOW)
    await restoreSets(snapshot, NOW)
    expect(await get('s2')).toMatchObject({ reps: 10, weightKg: 20, deletedAt: null })
  })

  it('does nothing with an empty snapshot', async () => {
    await restoreSets([], NOW)
    expect(await db.outbox.count()).toBe(0)
  })
})
