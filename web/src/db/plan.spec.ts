// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, workoutId } from '@/domain/ids'
import { db } from './dexie'
import {
  PlanError,
  listPlan,
  movePlanned,
  planExercise,
  purgeStalePlan,
  registerSet,
  removePlanned,
  undoRegisterSet,
} from './plan'

const USER = 'u1'
const DATE = '2026-12-08'

const plan = (name: string, category: 'peito' | 'biceps' = 'peito') =>
  planExercise({ userId: USER, date: DATE, name, category })

const outbox = async () => (await db.outbox.toArray()).map((e) => e.entity)

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('planExercise', () => {
  it('adds in order, collapses spaces, and never touches outbox, exercises or workouts', async () => {
    await plan('  Supino   reto ')
    await plan('Rosca direta', 'biceps')

    const rows = await listPlan(DATE)
    expect(rows.map((r) => [r.id, r.name, r.exerciseOrder])).toEqual([
      [`${DATE}:supino reto`, 'Supino reto', 0],
      [`${DATE}:rosca direta`, 'Rosca direta', 1],
    ])
    expect(await db.outbox.count()).toBe(0)
    expect(await db.exercises.count()).toBe(0)
    expect(await db.workouts.count()).toBe(0)
  })

  it('rejects a duplicate name (normalized) and an empty name', async () => {
    await plan('Supino reto')
    await expect(plan('SUPINO  RETO')).rejects.toMatchObject({ code: 'duplicate' })
    await expect(plan('   ')).rejects.toBeInstanceOf(PlanError)
    expect(await db.plan.count()).toBe(1)
  })

  it('rejects a name that already has sets today', async () => {
    await registerSet({
      userId: USER,
      date: DATE,
      item: { exerciseOrder: 0, name: 'Supino reto', category: 'peito' },
      reps: 10,
      weightKg: 20,
    })
    await expect(plan('supino reto')).rejects.toMatchObject({ code: 'duplicate' })
  })

  it('enforces the limit of 20 exercises per day', async () => {
    for (let i = 0; i < 20; i++) await plan(`Exercicio ${i}`)
    await expect(plan('Exercicio 21')).rejects.toMatchObject({ code: 'day_limit' })
    expect(await db.plan.count()).toBe(20)
  })

  it('continues the order after exercises that already have sets', async () => {
    await registerSet({
      userId: USER,
      date: DATE,
      item: { exerciseOrder: 4, name: 'Supino reto', category: 'peito' },
      reps: 10,
      weightKg: 20,
    })
    expect((await plan('Crucifixo')).exerciseOrder).toBe(5)
  })
})

describe('registerSet', () => {
  const register = (reps = 10, weightKg = 20, order = 0, name = 'Supino reto') =>
    registerSet({
      userId: USER,
      date: DATE,
      item: { exerciseOrder: order, name, category: 'peito' },
      reps,
      weightKg,
    })

  it('numbers sets sequentially and queues only sets, exercises and workouts', async () => {
    const first = await register()
    const second = await register(8, 22.5)
    const third = await register()

    expect([first.setNumber, second.setNumber, third.setNumber]).toEqual([1, 2, 3])
    const entities = await outbox()
    expect(entities.filter((e) => e === 'sets')).toHaveLength(3)
    expect(entities.filter((e) => e === 'exercises')).toHaveLength(1)
    expect(entities.filter((e) => e === 'workouts')).toHaveLength(1)
    expect(entities.every((e) => ['sets', 'exercises', 'workouts'].includes(e))).toBe(true)
  })

  it('derives the deterministic ids only at the first set', async () => {
    await plan('Supino reto')
    expect(await db.exercises.count()).toBe(0)
    const { setId } = await register()
    const set = await db.sets.get(setId)
    expect(set?.exerciseId).toBe(exerciseId(USER, 'Supino reto'))
    expect(set?.workoutId).toBe(workoutId(USER, DATE))
  })

  it('removes the exercise from the plan on the first set and undo restores it', async () => {
    const planned = await plan('Supino reto')
    const first = await register()
    expect(first.restorePlan).toEqual(planned)
    expect(await listPlan(DATE)).toEqual([])

    const second = await register()
    expect(second.restorePlan).toBeUndefined()

    await undoRegisterSet({ setId: second.setId })
    expect(await listPlan(DATE)).toEqual([])

    await undoRegisterSet({ setId: first.setId, restorePlan: first.restorePlan })
    expect(await listPlan(DATE)).toEqual([planned])
    expect((await db.sets.get(first.setId))?.deletedAt).not.toBeNull()
    expect(await outbox()).not.toContain('plan')
  })

  it('computes setNumber after an undo and rejects invalid values and the 11th set', async () => {
    const a = await register()
    await undoRegisterSet({ setId: a.setId })
    expect((await register()).setNumber).toBe(1)

    await expect(register(0)).rejects.toMatchObject({ code: 'invalid_reps' })
    await expect(register(10, 1000)).rejects.toMatchObject({ code: 'invalid_weight' })
    for (let i = 0; i < 9; i++) await register()
    await expect(register()).rejects.toMatchObject({ code: 'set_limit' })
  })

  it('registers a planned exercise separately when another exercise takes its slot', async () => {
    const planned = await plan('Supino reto')
    const other = await register(10, 20, planned.exerciseOrder, 'Crucifixo')

    const first = await register(8, 25, planned.exerciseOrder)

    expect(first).toMatchObject({ setNumber: 1, restorePlan: planned })
    const [original, added] = await db.sets.bulkGet([other.setId, first.setId])
    expect(original?.exerciseOrder).toBe(planned.exerciseOrder)
    expect(added?.exerciseOrder).toBeGreaterThan(planned.exerciseOrder)
    expect(await listPlan(DATE)).toEqual([])
  })

  it('preserves the occupied slot when a stale series submission has no planned exercise', async () => {
    await register(10, 20, 0, 'Crucifixo')
    const pending = await db.outbox.count()

    await expect(register()).rejects.toMatchObject({ code: 'slot_changed' })
    expect(await db.sets.count()).toBe(1)
    expect(await db.outbox.count()).toBe(pending)
  })
})

describe('movePlanned, removePlanned and purgeStalePlan', () => {
  it('swaps neighbours, ignores the edges, and removal returns the row', async () => {
    await plan('A')
    await plan('B')
    await plan('C')
    await movePlanned({ date: DATE, nameNorm: 'c', direction: 'up' })
    await movePlanned({ date: DATE, nameNorm: 'a', direction: 'up' })
    expect((await listPlan(DATE)).map((r) => r.name)).toEqual(['A', 'C', 'B'])

    const removed = await removePlanned({ date: DATE, nameNorm: 'c' })
    expect(removed?.name).toBe('C')
    expect((await listPlan(DATE)).map((r) => r.name)).toEqual(['A', 'B'])
    expect(await db.outbox.count()).toBe(0)
  })

  it('purges plan rows of past days only', async () => {
    await planExercise({ userId: USER, date: '2026-12-07', name: 'Ontem', category: 'peito' })
    await plan('Hoje')
    await purgeStalePlan(DATE)
    expect((await db.plan.toArray()).map((r) => r.name)).toEqual(['Hoje'])
  })
})

describe('registerSet.record ("Novo RP!", B-36/B-37)', () => {
  const put = (date: string, kg: number, name = 'Supino reto', order = 0) =>
    registerSet({
      userId: USER,
      date,
      item: { exerciseOrder: order, name, category: 'peito' },
      reps: 10,
      weightKg: kg,
    })

  it('is null for the very first set and for later sets of the first session', async () => {
    expect((await put('2026-12-01', 40)).record).toBeNull()
    expect((await put('2026-12-01', 50)).record).toBeNull()
  })

  it('reports a set strictly heavier than every previous one, with the previous best', async () => {
    await put('2026-12-01', 60)
    const { record } = await put(DATE, 66)
    expect(record).toEqual({
      exerciseId: exerciseId(USER, 'Supino reto'),
      exerciseName: 'Supino reto',
      category: 'peito',
      previousKg: 60,
      newKg: 66,
    })
  })

  it('is null on a tie, on a lighter set and on 0 kg', async () => {
    await put('2026-12-01', 60)
    expect((await put(DATE, 60)).record).toBeNull()
    expect((await put(DATE, 50)).record).toBeNull()
    expect((await put(DATE, 0)).record).toBeNull()
  })

  it('never flashes when the best previous load is 0 kg', async () => {
    await put('2026-12-01', 0)
    expect((await put(DATE, 10)).record).toBeNull()
  })

  it('flashes each set that beats the record seen so far, including today (D-N3)', async () => {
    await put('2026-12-01', 40)
    const shown: (number | null)[] = []
    for (const kg of [42.5, 42.5, 45]) shown.push((await put(DATE, kg)).record?.newKg ?? null)
    expect(shown).toEqual([42.5, null, 45])
  })

  it('ignores deleted sets and deleted workouts when looking for the previous record', async () => {
    const heavy = await put('2026-11-20', 100)
    await put('2026-12-01', 60)
    await undoRegisterSet({ setId: heavy.setId })
    expect((await put(DATE, 66)).record?.previousKg).toBe(60)

    await db.workouts.update(workoutId(USER, '2026-12-01'), { deletedAt: '2026-12-02T00:00:00.000Z' })
    expect((await put('2026-12-09', 67)).record?.previousKg).toBe(66)
  })

  it('only compares sets of the same exercise', async () => {
    await put('2026-12-01', 100, 'Crucifixo', 1)
    await put('2026-12-01', 40)
    expect((await put(DATE, 45)).record?.previousKg).toBe(40)
  })

  it('flashes again when the set is undone and registered again', async () => {
    await put('2026-12-01', 60)
    const first = await put(DATE, 66)
    await undoRegisterSet({ setId: first.setId })
    expect((await put(DATE, 66)).record?.newKg).toBe(66)
  })

  it('queues only the set itself (no extra outbox rows for a record)', async () => {
    await put('2026-12-01', 60)
    await db.outbox.clear()
    expect((await put(DATE, 66)).record).not.toBeNull()
    expect(await outbox()).toEqual(['workouts', 'sets'])
  })
})
