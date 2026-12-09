// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { db } from './dexie'
import {
  MAX_REPEAT_SOURCES,
  listRepeatSources,
  repeatWorkout,
  undoRepeat,
} from './repeatWorkout'
import { MAX_DAY_EXERCISES, PlanError, listPlan, planExercise, registerSet } from './plan'
import { deleteSets, saveExercise } from './repositories'
import type { Category } from './types'

const USER = 'u1'
const TODAY = '2026-12-08'

type Seed = [name: string, category: Category, sets?: [reps: number, kg: number][]]

/** Saves one exercise slot per entry, in order (slot index = exerciseOrder). */
async function seed(date: string, entries: Seed[]): Promise<string> {
  const wid = workoutId(USER, date)
  for (const [order, [name, category, sets = [[10, 20]]]] of entries.entries()) {
    await saveExercise({
      exercise: { id: exerciseId(USER, name), name, nameNorm: normalize(name), category },
      workout: { id: wid, date },
      exerciseOrder: order,
      sets: sets.map(([reps, weightKg], i) => ({ id: newSetId(), setNumber: i + 1, reps, weightKg })),
    })
  }
  return wid
}

const repeat = (sourceWorkoutId: string) =>
  repeatWorkout({ userId: USER, date: TODAY, sourceWorkoutId })

const planNames = async () => (await listPlan(TODAY)).map((p) => p.name)

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('listRepeatSources (A1.1)', () => {
  it('is empty without a previous workout, and never offers today', async () => {
    expect(await listRepeatSources(TODAY)).toEqual([])
    await seed(TODAY, [['Supino reto', 'peito']])
    expect(await listRepeatSources(TODAY)).toEqual([])
  })

  it('returns the most recent workout first, with exercises in order and the current category', async () => {
    await seed('2026-12-01', [['Remada', 'costas']])
    const recent = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Rosca direta', 'biceps'],
    ])
    await db.exercises.update(exerciseId(USER, 'Rosca direta'), { category: 'ombro' })

    const [first, second] = await listRepeatSources(TODAY)
    expect(first).toMatchObject({ workoutId: recent, date: '2026-12-05', title: 'Treino de peito e ombro' })
    expect(first.exercises).toEqual([
      { name: 'Supino reto', category: 'peito', exerciseOrder: 0 },
      { name: 'Rosca direta', category: 'ombro', exerciseOrder: 1 },
    ])
    expect(second.date).toBe('2026-12-01')
  })

  it('skips deleted workouts and days without active sets', async () => {
    await seed('2026-12-01', [['Remada', 'costas']])
    const emptied = await seed('2026-12-03', [['Agachamento', 'quadriceps', [[10, 50]]]])
    const deleted = await seed('2026-12-04', [['Supino reto', 'peito']])
    const sets = await db.sets.where('workoutId').equals(emptied).toArray()
    await deleteSets(sets.map((s) => s.id))
    await db.workouts.update(deleted, { deletedAt: '2026-12-04T10:00:00.000Z' })

    const found = await listRepeatSources(TODAY)
    expect(found.map((s) => s.date)).toEqual(['2026-12-01'])
  })

  it('keeps one workout per distinct title (the most recent) up to the limit', async () => {
    await seed('2026-11-20', [['Supino reto', 'peito']])
    await seed('2026-11-25', [['Remada', 'costas']])
    await seed('2026-12-01', [['Supino inclinado', 'peito']]) // same title as 11-20
    await seed('2026-12-03', [['Agachamento', 'quadriceps']])
    await seed('2026-12-05', [['Rosca direta', 'biceps']])
    await seed('2026-11-10', [['Elevação lateral', 'ombro']])
    await seed('2026-11-01', [['Elevação frontal', 'ombro']]) // title already seen

    const found = await listRepeatSources(TODAY)
    expect(found.map((s) => [s.date, s.title])).toEqual([
      ['2026-12-05', 'Treino de bíceps'],
      ['2026-12-03', 'Treino de quadríceps'],
      ['2026-12-01', 'Treino de peito'],
      ['2026-11-25', 'Treino de costas'],
      ['2026-11-10', 'Treino de ombro'],
    ])
    expect(found).toHaveLength(MAX_REPEAT_SOURCES)
    expect(await listRepeatSources(TODAY, 2)).toHaveLength(2)
  })

  it('looks past the first page of workouts to fill the limit', async () => {
    // 25 workouts with the same title, then an older one with another title.
    await seed('2026-10-01', [['Remada', 'costas']])
    for (let day = 1; day <= 25; day++) {
      await seed(`2026-11-${String(day).padStart(2, '0')}`, [['Supino reto', 'peito']])
    }
    const found = await listRepeatSources(TODAY)
    expect(found.map((s) => s.date)).toEqual(['2026-11-25', '2026-10-01'])
  })

  it('lists an exercise that sits in two slots once, at its first position', async () => {
    const wid = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Crucifixo', 'peito'],
    ])
    await saveExercise({
      exercise: {
        id: exerciseId(USER, 'Supino reto'),
        name: 'Supino reto',
        nameNorm: 'supino reto',
        category: 'peito',
      },
      workout: { id: wid, date: '2026-12-05' },
      exerciseOrder: 2,
      sets: [{ id: newSetId(), setNumber: 1, reps: 8, weightKg: 25 }],
    })
    const [source] = await listRepeatSources(TODAY)
    expect(source.exercises.map((e) => [e.name, e.exerciseOrder])).toEqual([
      ['Supino reto', 0],
      ['Crucifixo', 1],
    ])
  })
})

describe('repeatWorkout (A1.2)', () => {
  it('copies name, current category and order, and touches nothing but `plan`', async () => {
    const source = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Rosca direta', 'biceps'],
      ['Remada', 'costas'],
    ])
    await db.exercises.update(exerciseId(USER, 'Remada'), { category: 'ombro' })
    const outboxBefore = await db.outbox.count()
    const setsBefore = await db.sets.count()

    const result = await repeat(source)

    expect(result.skippedDuplicate).toBe(0)
    expect(result.skippedLimit).toBe(0)
    expect(result.added.map((p) => [p.id, p.name, p.category, p.exerciseOrder])).toEqual([
      [`${TODAY}:supino reto`, 'Supino reto', 'peito', 0],
      [`${TODAY}:rosca direta`, 'Rosca direta', 'biceps', 1],
      [`${TODAY}:remada`, 'Remada', 'ombro', 2],
    ])
    expect(await listPlan(TODAY)).toEqual(result.added)
    expect(await db.outbox.count()).toBe(outboxBefore)
    expect(await db.sets.count()).toBe(setsBefore)
    expect(await db.workouts.get(workoutId(USER, TODAY))).toBeUndefined()
  })

  it('does nothing for an unknown source', async () => {
    expect(await repeat('nope')).toEqual({ added: [], skippedDuplicate: 0, skippedLimit: 0 })
    expect(await db.plan.count()).toBe(0)
  })

  it('skips exercises already planned or with sets today and appends the rest at the end', async () => {
    const source = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Crucifixo', 'peito'],
      ['Rosca direta', 'biceps'],
      ['Remada', 'costas'],
    ])
    await planExercise({ userId: USER, date: TODAY, name: 'SUPINO  reto', category: 'peito' })
    await registerSet({
      userId: USER,
      date: TODAY,
      item: { exerciseOrder: 1, name: 'Crucifixo', category: 'peito' },
      reps: 10,
      weightKg: 15,
    })

    const result = await repeat(source)

    expect(result.skippedDuplicate).toBe(2)
    expect(result.added.map((p) => [p.name, p.exerciseOrder])).toEqual([
      ['Rosca direta', 2],
      ['Remada', 3],
    ])
    expect(await planNames()).toEqual(['SUPINO reto', 'Rosca direta', 'Remada'])
  })

  it('reports when every exercise is already in the day', async () => {
    const source = await seed('2026-12-05', [['Supino reto', 'peito']])
    await planExercise({ userId: USER, date: TODAY, name: 'Supino reto', category: 'peito' })
    expect(await repeat(source)).toEqual({ added: [], skippedDuplicate: 1, skippedLimit: 0 })
  })

  it('is idempotent: a second tap adds nothing', async () => {
    const source = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Remada', 'costas'],
    ])
    const [a, b] = await Promise.all([repeat(source), repeat(source)])
    expect(a.added.length + b.added.length).toBe(2)
    expect(await db.plan.count()).toBe(2)
    const again = await repeat(source)
    expect(again).toEqual({ added: [], skippedDuplicate: 2, skippedLimit: 0 })
  })

  it('enforces the limit of 20 exercises, counting slots with sets and planned rows', async () => {
    const names = Array.from({ length: 6 }, (_, i) => `Origem ${i}`)
    const source = await seed(
      '2026-12-05',
      names.map((n): Seed => [n, 'peito']),
    )
    // 12 planned + 4 with sets = 16 of 20: only 4 of the 6 fit.
    for (let i = 0; i < 12; i++) {
      await planExercise({ userId: USER, date: TODAY, name: `Plano ${i}`, category: 'biceps' })
    }
    for (let i = 0; i < 4; i++) {
      await registerSet({
        userId: USER,
        date: TODAY,
        item: { exerciseOrder: 20 + i, name: `Feito ${i}`, category: 'costas' },
        reps: 10,
        weightKg: 10,
      })
    }

    const result = await repeat(source)

    expect(result.added.map((p) => p.name)).toEqual(names.slice(0, 4))
    expect(result.skippedLimit).toBe(2)
    expect(result.skippedDuplicate).toBe(0)
    expect((await listPlan(TODAY)).length).toBe(16)
  })

  it('a source with the same exercise in two slots enters once', async () => {
    const wid = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Remada', 'costas'],
    ])
    await saveExercise({
      exercise: {
        id: exerciseId(USER, 'Supino reto'),
        name: 'Supino reto',
        nameNorm: 'supino reto',
        category: 'peito',
      },
      workout: { id: wid, date: '2026-12-05' },
      exerciseOrder: 2,
      sets: [{ id: newSetId(), setNumber: 1, reps: 8, weightKg: 25 }],
    })
    const result = await repeat(wid)
    expect(result.added.map((p) => [p.name, p.exerciseOrder])).toEqual([
      ['Supino reto', 0],
      ['Remada', 1],
    ])
    expect(result.skippedDuplicate).toBe(0)
  })

  it('applies the same duplicate and limit rules as planExercise', async () => {
    // Case set 1: duplicate of a planned item.
    const dup = await seed('2026-12-05', [['Supino reto', 'peito']])
    await planExercise({ userId: USER, date: TODAY, name: 'Supino reto', category: 'peito' })
    const viaRepeat = await repeat(dup)
    const viaPlan = await planExercise({ userId: USER, date: TODAY, name: 'Supino reto', category: 'peito' })
      .then(() => 'ok')
      .catch((e: PlanError) => e.code)
    expect(viaRepeat.skippedDuplicate).toBe(1)
    expect(viaPlan).toBe('duplicate')

    // Case set 2: the day is full.
    for (let i = 0; i < MAX_DAY_EXERCISES - 1; i++) {
      await planExercise({ userId: USER, date: TODAY, name: `Extra ${i}`, category: 'biceps' })
    }
    const other = await seed('2026-12-04', [['Remada', 'costas']])
    const limitedRepeat = await repeat(other)
    const limitedPlan = await planExercise({
      userId: USER,
      date: TODAY,
      name: 'Remada',
      category: 'costas',
    })
      .then(() => 'ok')
      .catch((e: PlanError) => e.code)
    expect(limitedRepeat.skippedLimit).toBe(1)
    expect(limitedPlan).toBe('day_limit')
  })
})

describe('undoRepeat (A1.3)', () => {
  it('removes the rows this action created', async () => {
    const source = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Remada', 'costas'],
    ])
    const { added } = await repeat(source)
    expect(await undoRepeat(added, USER)).toBe(0)
    expect(await db.plan.count()).toBe(0)
  })

  it('keeps rows whose exercise already got sets and says how many', async () => {
    const source = await seed('2026-12-05', [
      ['Supino reto', 'peito'],
      ['Remada', 'costas'],
      ['Rosca direta', 'biceps'],
    ])
    const { added } = await repeat(source)
    await registerSet({
      userId: USER,
      date: TODAY,
      item: { exerciseOrder: 0, name: 'Supino reto', category: 'peito' },
      reps: 10,
      weightKg: 40,
    })

    expect(await undoRepeat(added, USER)).toBe(1)
    // The planned row of the exercise with sets was dropped by registerSet; the empty ones are gone.
    expect(await db.plan.count()).toBe(0)
    expect((await db.sets.where('workoutId').equals(workoutId(USER, TODAY)).toArray()).filter((s) => s.deletedAt === null)).toHaveLength(1)
  })

  it('leaves unrelated planned rows alone and ignores an empty list', async () => {
    const source = await seed('2026-12-05', [['Supino reto', 'peito']])
    await planExercise({ userId: USER, date: TODAY, name: 'Crucifixo', category: 'peito' })
    const { added } = await repeat(source)
    expect(await undoRepeat([], USER)).toBe(0)
    await undoRepeat(added, USER)
    expect(await planNames()).toEqual(['Crucifixo'])
  })

  it('does not enqueue anything in the outbox', async () => {
    const source = await seed('2026-12-05', [['Supino reto', 'peito']])
    const before = await db.outbox.count()
    const { added } = await repeat(source)
    await undoRepeat(added, USER)
    expect(await db.outbox.count()).toBe(before)
  })
})
