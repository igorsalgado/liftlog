// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, workoutId } from '@/domain/ids'
import { db } from './dexie'
import { exerciseEventFacts } from './recordEventsQueries'
import { deleteSets, saveExercise } from './repositories'
import { saveExerciseWithRecords } from './saveWithRecords'

const USER = 'u1'
const EXERCISE = {
  id: exerciseId(USER, 'Supino reto'),
  name: 'Supino reto',
  nameNorm: 'supino reto',
  category: 'peito' as const,
}

/** The card "OK": the full list of sets of one slot. Set ids are `${date}-${n}` so a reopen reuses them. */
const save = (date: string, weights: number[], order = 0, exercise = EXERCISE) =>
  saveExerciseWithRecords({
    exercise,
    workout: { id: workoutId(USER, date), date },
    exerciseOrder: order,
    sets: weights.map((weightKg, i) => ({
      id: `${date}-${order}-${i + 1}`,
      setNumber: i + 1,
      reps: 10,
      weightKg,
    })),
  })

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('saveExerciseWithRecords (B-37)', () => {
  it('is null for the first session of the exercise', async () => {
    expect(await save('2026-12-01', [40, 45, 50])).toBeNull()
  })

  it('returns the record when a later day is strictly heavier', async () => {
    await save('2026-12-01', [60])
    expect(await save('2026-12-05', [50, 66])).toEqual({
      exerciseId: EXERCISE.id,
      exerciseName: 'Supino reto',
      category: 'peito',
      previousKg: 60,
      newKg: 66,
    })
  })

  it('is null on a tie, on a lighter day and on 0 kg', async () => {
    await save('2026-12-01', [60])
    expect(await save('2026-12-05', [60])).toBeNull()
    expect(await save('2026-12-06', [40])).toBeNull()
    expect(await save('2026-12-07', [0, 0])).toBeNull()
  })

  it('is null when the best previous load is 0 kg', async () => {
    await save('2026-12-01', [0])
    expect(await save('2026-12-05', [10])).toBeNull()
  })

  it('returns one record, the heaviest, when several sets are new in the same save', async () => {
    await save('2026-12-01', [40])
    const record = await save('2026-12-05', [42.5, 45, 44])
    expect(record?.newKg).toBe(45)
    expect(record?.previousKg).toBeGreaterThanOrEqual(40)
  })

  it('reopening the card and saving without changes does not flash again', async () => {
    await save('2026-12-01', [60])
    expect(await save('2026-12-05', [66])).not.toBeNull()
    expect(await save('2026-12-05', [66])).toBeNull()
  })

  it('flashes again when a set that was already a record is raised', async () => {
    await save('2026-12-01', [60])
    await save('2026-12-05', [66])
    expect((await save('2026-12-05', [70]))?.newKg).toBe(70)
  })

  it('does not flash when the edit lowers the record to a tie', async () => {
    await save('2026-12-01', [60])
    await save('2026-12-05', [66])
    expect(await save('2026-12-05', [60])).toBeNull()
  })

  it('does not flash for a card of another exercise', async () => {
    const crucifixo = {
      id: exerciseId(USER, 'Crucifixo'),
      name: 'Crucifixo',
      nameNorm: 'crucifixo',
      category: 'peito' as const,
    }
    await save('2026-12-01', [100], 1, crucifixo)
    await save('2026-12-01', [40])
    expect(await save('2026-12-05', [45])).toMatchObject({ previousKg: 40 })
  })

  it('writes exactly what saveExercise writes (rows and outbox), nothing extra', async () => {
    await save('2026-12-01', [60])
    await db.outbox.clear()
    const before = await db.sets.count()
    await save('2026-12-05', [66, 68])

    expect(await db.sets.count()).toBe(before + 2)
    const queued = (await db.outbox.toArray()).map((e) => e.entity).sort()
    expect(queued).toEqual(['sets', 'sets', 'workouts'])
  })

  it('leaves the same rows as a plain saveExercise', async () => {
    const plain = {
      exercise: EXERCISE,
      workout: { id: workoutId(USER, '2026-12-05'), date: '2026-12-05' },
      exerciseOrder: 0,
      sets: [{ id: 'x1', setNumber: 1, reps: 10, weightKg: 66 }],
      now: '2026-12-05T10:00:00.000Z',
    }
    await saveExercise(plain)
    const expected = await db.sets.toArray()
    await db.delete()
    await db.open()
    await saveExerciseWithRecords(plain)
    expect(await db.sets.toArray()).toEqual(expected)
  })

  it('rolls everything back when the save fails', async () => {
    await save('2026-12-01', [60])
    const sets = await db.sets.count()
    await expect(
      saveExerciseWithRecords({
        exercise: EXERCISE,
        workout: { id: workoutId(USER, '2026-12-05'), date: '2026-12-05' },
        exerciseOrder: 0,
        sets: [
          { id: 'dup', setNumber: 1, reps: 10, weightKg: 70 },
          { id: 'dup', setNumber: 2, reps: 10, weightKg: 71 },
          // Not cloneable into IndexedDB: the put throws mid-transaction.
          { id: 'bad', setNumber: 3, reps: 10, weightKg: (() => 1) as unknown as number },
        ],
      }),
    ).rejects.toBeDefined()
    expect(await db.sets.count()).toBe(sets)
  })
})

describe('exerciseEventFacts', () => {
  it('returns active sets of active workouts with date, order and number', async () => {
    await save('2026-12-01', [40, 50])
    await save('2026-12-05', [55])
    const facts = await exerciseEventFacts(EXERCISE.id)
    expect(facts.map((f) => [f.id, f.date, f.exerciseOrder, f.setNumber, f.weightKg]).sort()).toEqual([
      ['2026-12-01-0-1', '2026-12-01', 0, 1, 40],
      ['2026-12-01-0-2', '2026-12-01', 0, 2, 50],
      ['2026-12-05-0-1', '2026-12-05', 0, 1, 55],
    ])
  })

  it('leaves out deleted sets, deleted workouts and other exercises', async () => {
    const other = { ...EXERCISE, id: exerciseId(USER, 'Crucifixo'), name: 'Crucifixo', nameNorm: 'crucifixo' }
    await save('2026-12-01', [40, 50])
    await save('2026-12-02', [60], 1, other)
    await save('2026-12-03', [70])
    await deleteSets(['2026-12-01-0-2'])
    await db.workouts.update(workoutId(USER, '2026-12-03'), { deletedAt: '2026-12-04T00:00:00.000Z' })

    const facts = await exerciseEventFacts(EXERCISE.id)
    expect(facts.map((f) => f.id)).toEqual(['2026-12-01-0-1'])
  })

  it('is empty for an unknown exercise', async () => {
    expect(await exerciseEventFacts('nope')).toEqual([])
  })
})
