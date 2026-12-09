// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
import { DB_NAME, SCHEMA_V1, SCHEMA_V2, TreinoDB, db } from './dexie'

describe('Dexie schema', () => {
  afterEach(async () => {
    await db.delete()
  })

  it('opens the v2 workout schema with the tables from DATA_MODEL.md', async () => {
    await db.open()
    expect(db.name).toBe(`${DB_NAME}:unbound`)
    expect(db.verno).toBe(2)
    expect(db.tables.map((t) => t.name).sort()).toEqual(
      ['exercises', 'meta', 'outbox', 'plan', 'sets', 'workouts'].sort(),
    )
    expect(SCHEMA_V2.plan).toBe('id, date, [date+exerciseOrder]')
    expect(db.plan.schema.indexes.map((i) => i.src)).toEqual(['date', '[date+exerciseOrder]'])
  })

  it('upgrades v1 to v2 keeping every existing row and adding an empty plan', async () => {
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

    const v2 = new TreinoDB(name)
    try {
      await v2.open()
      expect(v2.verno).toBe(2)
      expect((await v2.exercises.get('e'))?.name).toBe('Supino')
      expect((await v2.sets.get('s'))?.reps).toBe(10)
      expect(await v2.outbox.count()).toBe(1)
      expect((await v2.meta.get('userId'))?.value).toBe('u1')
      expect(await v2.plan.count()).toBe(0)
    } finally {
      await v2.delete()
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
