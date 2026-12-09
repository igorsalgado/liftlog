import { exerciseId, workoutId } from '@/domain/ids'
import { ACCOUNT_OWNER, ACTIVE_PROFILE, DB_NAME, legacyDb, TreinoDB } from './dexie'

export { ACCOUNT_OWNER, ACTIVE_PROFILE } from './dexie'

const LEGACY_MIGRATED = 'legacyMigrated'
const accounts = new Map<string, TreinoDB>()

export async function cachedProfile<T>(): Promise<T | null> {
  return ((await legacyDb.profiles.get(ACTIVE_PROFILE))?.value as T | undefined) ?? null
}

/** A response from an older tab must never clear the newer tab's remembered profile. */
export async function forgetProfile(owner: string): Promise<void> {
  await legacyDb.transaction('rw', legacyDb.profiles, async () => {
    const profile = (await legacyDb.profiles.get(ACTIVE_PROFILE))?.value as { id?: string } | undefined
    if (profile?.id === owner) await legacyDb.profiles.delete(ACTIVE_PROFILE)
  })
}

export async function openAccountDatabase(owner: string): Promise<TreinoDB> {
  let database = accounts.get(owner)
  if (!database) {
    database = new TreinoDB(`${DB_NAME}:account:${owner}`)
    accounts.set(owner, database)
  }
  if ((await legacyDb.profiles.get(ACCOUNT_OWNER))?.value === owner) {
    await migrateLegacyRows(database, owner)
  }
  if (!(await database.meta.get(ACCOUNT_OWNER))) {
    await database.meta.put({ key: ACCOUNT_OWNER, value: owner })
  }
  return database
}

async function migrateLegacyRows(target: TreinoDB, owner: string): Promise<void> {
  const snapshot = await legacyDb.legacy.get('legacy')
  if (snapshot?.owner !== owner) return

  const exercises = snapshot.exercises.filter((row) => exerciseId(owner, row.name) === row.id)
  const workouts = snapshot.workouts.filter((row) => workoutId(owner, row.date) === row.id)
  const ids = {
    exercises: new Set(exercises.map(({ id }) => id)),
    workouts: new Set(workouts.map(({ id }) => id)),
    sets: new Set<string>(),
  }
  const sets = snapshot.sets.filter((row) => ids.exercises.has(row.exerciseId) && ids.workouts.has(row.workoutId))
  for (const row of sets) ids.sets.add(row.id)
  const outbox = snapshot.outbox.filter((entry) => ids[entry.entity].has(entry.entityId))
  const unverified = {
    exercises: snapshot.exercises.filter(({ id }) => !ids.exercises.has(id)),
    workouts: snapshot.workouts.filter(({ id }) => !ids.workouts.has(id)),
    sets: snapshot.sets.filter(({ id }) => !ids.sets.has(id)),
    outbox: snapshot.outbox.filter((entry) => !ids[entry.entity].has(entry.entityId)),
  }
  const mixed = Object.values(unverified).some((rows) => rows.length > 0)

  await target.transaction('rw', target.tables, async () => {
    // Concurrent tabs can take the same snapshot. Only the first may write it.
    if (await target.meta.get(LEGACY_MIGRATED)) return
    await target.exercises.bulkPut(exercises)
    await target.workouts.bulkPut(workouts)
    await target.sets.bulkPut(sets)
    await target.outbox.bulkPut(outbox)
    // Plans in the old cache have no owner field. A mixed cache cannot prove their owner.
    if (!mixed) await target.plan.bulkPut(snapshot.plan)
    await target.meta.put({ key: LEGACY_MIGRATED, value: true })
  })

  await legacyDb.transaction('rw', [legacyDb.profiles, legacyDb.legacy], async () => {
    if ((await legacyDb.profiles.get(ACCOUNT_OWNER))?.value !== owner) return
    if (mixed) {
      await legacyDb.legacy.put({ key: 'legacy', owner: null, ...unverified, plan: snapshot.plan })
    } else {
      await legacyDb.legacy.delete('legacy')
    }
    await legacyDb.profiles.delete(ACCOUNT_OWNER)
  })
}
