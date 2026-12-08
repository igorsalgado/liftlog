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

export class TreinoDB extends Dexie {
  exercises!: EntityTable<ExerciseRecord, 'id'>
  workouts!: EntityTable<WorkoutRecord, 'id'>
  sets!: EntityTable<SetRecord, 'id'>
  outbox!: EntityTable<OutboxEntry, 'seq'>
  meta!: EntityTable<MetaEntry, 'key'>
  plan!: EntityTable<PlanRecord, 'id'>

  constructor(name: string = DB_NAME) {
    super(name)
    this.version(1).stores(SCHEMA_V1)
    this.version(2).stores(SCHEMA_V2)
    // An old tab holding v1 open would block the upgrade: close and reload to pick up the new app.
    this.on('versionchange', () => {
      this.close()
      if (typeof location !== 'undefined') location.reload()
      return false
    })
  }
}

export const db = new TreinoDB()
