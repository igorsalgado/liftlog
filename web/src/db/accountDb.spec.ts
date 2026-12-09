// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exerciseId, workoutId } from '@/domain/ids'
import { ACCOUNT_OWNER, ACTIVE_PROFILE, cachedProfile, forgetProfile, openAccountDatabase } from './accountDb'
import { DB_NAME, legacyDb, TreinoDB } from './dexie'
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

async function addLegacyWorkout(previous: TreinoDB, owner: string): Promise<SetRecord> {
  const exercise = exerciseId(owner, name)
  const workout = workoutId(owner, day)
  await previous.exercises.put({
    id: exercise, name, nameNorm: 'supino', category: 'peito', updatedAt, deletedAt: null,
  })
  await previous.workouts.put({ id: workout, date: day, updatedAt, deletedAt: null })
  const set = {
    id: `set-${owner}`, workoutId: workout, exerciseId: exercise, exerciseOrder: 0,
    setNumber: 1, reps: 8, weightKg: 40, updatedAt, deletedAt: updatedAt,
  }
  await previous.sets.put(set)
  await previous.outbox.add({ entity: 'sets', entityId: set.id })
  return set
}

describe('account-specific offline data', () => {
  it('restores only verifiable legacy rows and keeps the original account queue separate', async () => {
    const previous = new TreinoDB(DB_NAME)
    await previous.meta.put({ key: ACCOUNT_OWNER, value: 'alice' })
    await previous.meta.put({ key: 'syncCursor', value: 'uncertain-legacy-cursor' })
    await previous.meta.put({ key: 'authUser', value: { id: 'alice' } })
    const aliceSet = await addLegacyWorkout(previous, 'alice')
    const unverified = await addLegacyWorkout(previous, 'bob')
    await previous.plan.put({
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
    const source = new TreinoDB(DB_NAME)
    const owner = 'carol'
    const original = await addLegacyWorkout(source, owner)
    await source.meta.put({ key: 'authUser', value: { id: owner } })
    await source.meta.put({ key: ACCOUNT_OWNER, value: owner })
    await source.plan.put({
      id: `${day}:rosca`, date: day, name: 'Rosca', nameNorm: 'rosca',
      category: 'biceps', exerciseOrder: 0, createdAt: updatedAt,
    })
    source.close()
    await legacyDb.open()
    const previous = new TreinoDB(DB_NAME)
    try {
      await previous.open()
      expect(await previous.sets.count()).toBe(0)
      expect(await previous.meta.get('authUser')).toBeUndefined()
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
