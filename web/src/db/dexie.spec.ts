// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { DB_NAME, SCHEMA_V1, TreinoDB, db } from './dexie'

describe('Dexie schema', () => {
  afterEach(async () => {
    await db.delete()
  })

  it('opens version 1 with the tables from DATA_MODEL.md', async () => {
    await db.open()
    expect(db.name).toBe(DB_NAME)
    expect(db.verno).toBe(1)
    expect(db.tables.map((t) => t.name).sort()).toEqual(
      ['exercises', 'meta', 'outbox', 'sets', 'workouts'].sort(),
    )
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
