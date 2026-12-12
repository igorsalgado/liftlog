// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
import { DB_NAME, SCHEMA_V1, SCHEMA_V2, TreinoDB, db } from './dexie'

describe('Dexie schema', () => {
  afterEach(async () => {
    await db.delete()
  })

  it('opens the v3 workout schema with local plans and completions', async () => {
    await db.open()
    expect(db.name).toBe(`${DB_NAME}:unbound`)
    expect(db.verno).toBe(3)
    expect(db.tables.map((t) => t.name).sort()).toEqual(
      ['exercises', 'meta', 'outbox', 'plan', 'sets', 'workouts', 'workoutPlans', 'workoutCompletions'].sort(),
    )
    expect(SCHEMA_V2.plan).toBe('id, date, [date+exerciseOrder]')
    expect(db.plan.schema.indexes.map((i) => i.src)).toEqual(['date', '[date+exerciseOrder]', 'aiPlanId'])
  })

  it('upgrades v1 to v3 keeping existing rows and adding empty plan tables', async () => {
    const name = 'treino-test-upgrade'
    const v1 = new Dexie(name)
    v1.version(1).stores(SCHEMA_V1)
    await v1
      .table('exercises')
      .add({ id: 'e', name: 'Supino', nameNorm: 'supino', category: 'peito', updatedAt: 't', deletedAt: null })
    await v1.table('sets').add({
      id: 's',
      workoutId: 'w',
      exerciseId: 'e',
      exerciseOrder: 0,
      setNumber: 1,
      reps: 10,
      weightKg: 20,
      updatedAt: 't',
      deletedAt: null,
    })
    await v1.table('outbox').add({ entity: 'sets', entityId: 's' })
    await v1.table('meta').add({ key: 'userId', value: 'u1' })
    v1.close()

    const upgraded = new TreinoDB(name)
    try {
      await upgraded.open()
      expect(upgraded.verno).toBe(3)
      expect((await upgraded.exercises.get('e'))?.name).toBe('Supino')
      expect((await upgraded.sets.get('s'))?.reps).toBe(10)
      expect(await upgraded.outbox.count()).toBe(1)
      expect((await upgraded.meta.get('userId'))?.value).toBe('u1')
      expect(await upgraded.plan.count()).toBe(0)
      expect(await upgraded.workoutPlans.count()).toBe(0)
      expect(await upgraded.workoutCompletions.count()).toBe(0)
    } finally {
      await upgraded.delete()
    }
  })

  it('upgrades v2 without changing a manual plan', async () => {
    const name = 'treino-test-manual-plan-upgrade'
    const v2 = new Dexie(name)
    v2.version(1).stores(SCHEMA_V1)
    v2.version(2).stores(SCHEMA_V2)
    const plan = {
      id: '2026-12-12:supino', date: '2026-12-12', name: 'Supino', nameNorm: 'supino',
      category: 'peito', exerciseOrder: 0, createdAt: '2026-12-12T00:00:00.000Z',
    }
    await v2.table('plan').add(plan)
    v2.close()

    const upgraded = new TreinoDB(name)
    try {
      expect(await upgraded.plan.get(plan.id)).toEqual(plan)
      expect(await upgraded.workoutPlans.count()).toBe(0)
    } finally {
      await upgraded.delete()
    }
  })

  it('declares the documented primary keys and indexes', async () => {
    await db.open()
    const describeTable = (name: string) => {
      const schema = db.table(name).schema
      return [schema.primKey.src, ...schema.indexes.map((i) => i.src)]
    }
    expect(describeTable('exercises')).toEqual(['id', 'nameNorm', 'category', 'updatedAt', 'deletedAt'])
    expect(describeTable('workouts')).toEqual(['id', 'date', 'updatedAt', 'deletedAt'])
    expect(describeTable('sets')).toEqual([
      'id',
      'workoutId',
      'exerciseId',
      '[workoutId+exerciseOrder]',
      'updatedAt',
      'deletedAt',
    ])
    expect(describeTable('outbox')).toEqual(['++seq', 'entity', 'entityId'])
    expect(describeTable('meta')).toEqual(['key'])
    expect(db.outbox.schema.primKey.auto).toBe(true)
  })

  it('keeps the schema string identical to the doc', () => {
    expect(SCHEMA_V1.sets).toBe(
      'id, workoutId, exerciseId, [workoutId+exerciseOrder], updatedAt, deletedAt',
    )
  })

  it('assigns increasing outbox seq numbers', async () => {
    const local = new TreinoDB('treino-test-outbox')
    try {
      const a = await local.outbox.add({ entity: 'sets', entityId: 'x' })
      const b = await local.outbox.add({ entity: 'sets', entityId: 'y' })
      expect(b).toBeGreaterThan(a ?? Infinity)
    } finally {
      await local.delete()
    }
  })
})
