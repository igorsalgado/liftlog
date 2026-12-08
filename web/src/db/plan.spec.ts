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

const plan = (name: string, category: 'peito' | 'braco' = 'peito') =>
  planExercise({ userId: USER, date: DATE, name, category })

const outbox = async () => (await db.outbox.toArray()).map((e) => e.entity)

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('planExercise', () => {
  it('adds in order, collapses spaces, and never touches outbox, exercises or workouts', async () => {
    await plan('  Supino   reto ')
    await plan('Rosca direta', 'braco')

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
