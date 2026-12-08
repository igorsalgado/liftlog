import Dexie, { type EntityTable } from 'dexie'
import type { ExerciseRecord, MetaEntry, OutboxEntry, SetRecord, WorkoutRecord } from './types'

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

export class TreinoDB extends Dexie {
  exercises!: EntityTable<ExerciseRecord, 'id'>
  workouts!: EntityTable<WorkoutRecord, 'id'>
  sets!: EntityTable<SetRecord, 'id'>
  outbox!: EntityTable<OutboxEntry, 'seq'>
  meta!: EntityTable<MetaEntry, 'key'>

  constructor(name: string = DB_NAME) {
    super(name)
    this.version(1).stores(SCHEMA_V1)
  }
}

export const db = new TreinoDB()
