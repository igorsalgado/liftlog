// @vitest-environment node
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, workoutId } from '@/domain/ids'
import { ACCOUNT_OWNER, ACTIVE_PROFILE, cachedProfile, forgetProfile, openAccountDatabase } from './accountDb'
import { DB_NAME, SCHEMA_V2, legacyDb, TreinoDB } from './dexie'
import type { SetRecord } from './types'

const accountDbs: TreinoDB[] = []
const day = '2026-12-09'
const name = 'Supino'
const updatedAt = '2026-12-09T12:00:00.000Z'

afterEach(async () => {
  await legacyDb.delete()
  while (accountDbs.length) await accountDbs.pop()!.delete()
})
beforeEach(() => legacyDb.close({ disableAutoOpen: false }))

function openPreviousSchema() {
  const previous = new Dexie(DB_NAME)
  previous.version(2).stores(SCHEMA_V2)
  return previous
}

async function addLegacyWorkout(previous: Dexie, owner: string): Promise<SetRecord> {
  const exercise = exerciseId(owner, name)
  const workout = workoutId(owner, day)
  await previous.table('exercises').put({
    id: exercise, name, nameNorm: 'supino', category: 'peito', updatedAt, deletedAt: null,
  })
  await previous.table('workouts').put({ id: workout, date: day, updatedAt, deletedAt: null })
  const set = {
    id: `set-${owner}`, workoutId: workout, exerciseId: exercise, exerciseOrder: 0,
    setNumber: 1, reps: 8, weightKg: 40, updatedAt, deletedAt: updatedAt,
  }
  await previous.table('sets').put(set)
  await previous.table('outbox').add({ entity: 'sets', entityId: set.id })
  return set
}

describe('account-specific offline data', () => {
  it('restores only verifiable legacy rows and keeps the original account queue separate', async () => {
    const previous = openPreviousSchema()
    await previous.table('meta').put({ key: ACCOUNT_OWNER, value: 'alice' })
    await previous.table('meta').put({ key: 'syncCursor', value: 'uncertain-legacy-cursor' })
    await previous.table('meta').put({ key: 'authUser', value: { id: 'alice' } })
    const aliceSet = await addLegacyWorkout(previous, 'alice')
    const unverified = await addLegacyWorkout(previous, 'bob')
    await previous.table('plan').put({
      id: `${day}:rosca`, date: day, name: 'Rosca', nameNorm: 'rosca',
      category: 'biceps', exerciseOrder: 0, createdAt: updatedAt,
    })

    previous.close()
    expect(await cachedProfile()).toEqual({ id: 'alice' })
    const alice = await openAccountDatabase('alice')
    const bob = await openAccountDatabase('bob')
    accountDbs.push(alice, bob)

    expect(await alice.sets.toArray()).toEqual([aliceSet])
    expect(await alice.outbox.toArray()).toEqual([{ seq: 1, entityId: aliceSet.id, entity: 'sets' }])
    expect(await alice.plan.count()).toBe(0)
    expect(await alice.meta.get('syncCursor')).toBeUndefined()
    expect(await bob.sets.count()).toBe(0)
    expect(await bob.outbox.count()).toBe(0)
    expect(await bob.plan.count()).toBe(0)
    expect((await legacyDb.legacy.get('legacy'))?.sets).toEqual([unverified])
    expect((await legacyDb.legacy.get('legacy'))?.plan).toHaveLength(1)
  })

  it('cannot erase a newer tab’s cached profile when an old session expires', async () => {
    await legacyDb.profiles.put({ key: ACTIVE_PROFILE, value: { id: 'bob' } })
    await forgetProfile('alice')
    expect(await cachedProfile()).toEqual({ id: 'bob' })
    await forgetProfile('bob')
    expect(await cachedProfile()).toBeNull()
  })

  it('keeps the upgraded profile and staged rows separate from an old client', async () => {
    const source = openPreviousSchema()
    const owner = 'carol'
    const original = await addLegacyWorkout(source, owner)
    await source.table('meta').put({ key: 'authUser', value: { id: owner } })
    await source.table('meta').put({ key: ACCOUNT_OWNER, value: owner })
    await source.table('plan').put({
      id: `${day}:rosca`, date: day, name: 'Rosca', nameNorm: 'rosca',
      category: 'biceps', exerciseOrder: 0, createdAt: updatedAt,
    })
    source.close()
    await legacyDb.open()
    const previous = openPreviousSchema()
    try {
      await previous.open()
      expect(await previous.table('sets').count()).toBe(0)
      expect(await previous.table('meta').get('authUser')).toBeUndefined()
      // This is the old client's logout behavior.
      await Promise.all(previous.tables.map((table) => table.clear()))
      expect(await cachedProfile()).toEqual({ id: owner })
      expect((await legacyDb.legacy.get('legacy'))?.sets).toEqual([original])
      const restored = await openAccountDatabase(owner)
      accountDbs.push(restored)
      expect(await restored.sets.toArray()).toEqual([original])
      expect(await restored.plan.count()).toBe(1)
      expect(await legacyDb.legacy.get('legacy')).toBeUndefined()
    } finally {
      previous.close()
    }
  })
})
