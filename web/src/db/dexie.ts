import type { CachedWorkoutPlan, LocalCompletion } from './workoutPlans'
import Dexie, { type EntityTable } from 'dexie'
import type {
  ExerciseRecord,
  MetaEntry,
  OutboxEntry,
  PlanRecord,
  SetRecord,
  WorkoutRecord,
} from './types'

export const DB_NAME = 'treino'
export const ACTIVE_PROFILE = 'activeAuthUser'
export const ACCOUNT_OWNER = 'userId'

// Schema from docs/DATA_MODEL.md (section "Dexie"). Never edit a published version:
// add `this.version(n + 1)` with an upgrade instead.
export const SCHEMA_V1 = {
  exercises: 'id, nameNorm, category, updatedAt, deletedAt',
  workouts: 'id, date, updatedAt, deletedAt',
  sets: 'id, workoutId, exerciseId, [workoutId+exerciseOrder], updatedAt, deletedAt',
  outbox: '++seq, entity, entityId',
  meta: 'key',
} as const

// v2 (ADR-12): adds the local-only `plan` table. No data upgrade; never goes through the outbox.
export const SCHEMA_V2 = {
  ...SCHEMA_V1,
  plan: 'id, date, [date+exerciseOrder]',
} as const

const SCHEMA_V3 = {
  ...SCHEMA_V2,
  plan: 'id, date, [date+exerciseOrder], aiPlanId',
  workoutPlans: 'id',
  workoutCompletions: 'workout_id, state',
} as const

export class TreinoDB extends Dexie {
  exercises!: EntityTable<ExerciseRecord, 'id'>
  workouts!: EntityTable<WorkoutRecord, 'id'>
  sets!: EntityTable<SetRecord, 'id'>
  outbox!: EntityTable<OutboxEntry, 'seq'>
  meta!: EntityTable<MetaEntry, 'key'>
  plan!: EntityTable<PlanRecord, 'id'>
  workoutPlans!: EntityTable<CachedWorkoutPlan, 'id'>
  workoutCompletions!: EntityTable<LocalCompletion, 'workout_id'>

  constructor(name: string = DB_NAME) {
    super(name)
    this.version(1).stores(SCHEMA_V1)
    this.version(2).stores(SCHEMA_V2)
    this.version(3).stores(SCHEMA_V3)
    // An old tab holding an earlier version open would block the upgrade.
    this.on('versionchange', () => {
      this.close()
      if (typeof location !== 'undefined') location.reload()
      return false
    })
  }
}

export interface LegacySnapshot {
  key: 'legacy'
  owner: unknown
  exercises: ExerciseRecord[]
  workouts: WorkoutRecord[]
  sets: SetRecord[]
  outbox: OutboxEntry[]
  plan: PlanRecord[]
}

class AccountDirectory extends Dexie {
  profiles!: EntityTable<MetaEntry, 'key'>
  legacy!: EntityTable<LegacySnapshot, 'key'>

  constructor() {
    super(DB_NAME)
    this.version(1).stores(SCHEMA_V1)
    this.version(2).stores(SCHEMA_V2)
    // Old Dexie clients can reopen newer versions. Transfer rows atomically to a store
    // only the new client uses, and leave the old schema empty to avoid a reopen upgrade.
    this.version(3).stores({
      ...SCHEMA_V2,
      profiles: 'key',
      legacy: 'key',
    }).upgrade(async (tx) => {
      const meta = tx.table<MetaEntry, string>('meta')
      const profiles = tx.table<MetaEntry, string>('profiles')
      const [owner, profile, exercises, workouts, sets, outbox, plan] = await Promise.all([
        meta.get(ACCOUNT_OWNER),
        meta.get('authUser'),
        tx.table<ExerciseRecord>('exercises').toArray(),
        tx.table<WorkoutRecord>('workouts').toArray(),
        tx.table<SetRecord>('sets').toArray(),
        tx.table<OutboxEntry>('outbox').toArray(),
        tx.table<PlanRecord>('plan').toArray(),
      ])
      if (profile) await profiles.put({ key: ACTIVE_PROFILE, value: profile.value })
      if (exercises.length || workouts.length || sets.length || outbox.length || plan.length) {
        await tx.table<LegacySnapshot>('legacy').put({
          key: 'legacy', owner: owner?.value, exercises, workouts, sets, outbox, plan,
        })
        if (owner) await profiles.put(owner)
      }
      await Promise.all([
        ...['exercises', 'workouts', 'sets', 'outbox', 'plan'].map((name) => tx.table(name).clear()),
        meta.clear(),
      ])
    })
  }
}

export const legacyDb = new AccountDirectory()
export let db = new TreinoDB(`${DB_NAME}:unbound`)

let boundOwner: string | null = null

/** Once a screen can access an account, its pending callbacks must stay on that database. */
export function bindAccountDatabase(owner: string, database: TreinoDB): boolean {
  if (boundOwner !== null && boundOwner !== owner) return false
  boundOwner = owner
  db = database
  return true
}
