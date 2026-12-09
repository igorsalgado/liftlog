// Retroactive edition of sets (docs/features/editar-historico.md, ADR-16). Every write is
// a row of `sets` plus an outbox entry; the `workouts` row is never touched, so a day with
// no active sets simply disappears from the history while a later set on the same day stays
// visible. `updatedAt` is strictly increasing (`bump`) because the server only applies a
// strictly greater `updated_at`, which also matters for "Desfazer" in the same millisecond.
import { toCents } from '@/domain/weight'
import { db } from './dexie'
import { PlanError } from './plan'
import type { OutboxEntry, SetRecord, Timestamp } from './types'

export interface SetEdit {
  id: string
  reps: number
  weightKg: number
}

export interface UpdateExerciseSetsInput {
  workoutId: string
  exerciseOrder: number
  edits: SetEdit[]
  removeIds: string[]
  expected?: readonly SetRecord[]
  /** Defaults to the current time. */
  now?: Timestamp
}

export interface EditResult {
  /** The rows that were rewritten, as they were before the change (input of `restoreSets`). */
  snapshot: SetRecord[]
  /** True when the exercise slot has no active set left. */
  emptied: boolean
}

const nowIso = (): Timestamp => new Date().toISOString()
const isActive = (row: { deletedAt: Timestamp | null }): boolean => row.deletedAt === null

/** `max(now, prev + 1 ms)` as ISO 8601 with milliseconds. */
export function bump(prevUpdatedAt: Timestamp, now: Timestamp = nowIso()): Timestamp {
  const prev = Date.parse(prevUpdatedAt)
  const current = Date.parse(now)
  if (Number.isNaN(prev)) return now
  return new Date(Math.max(current, prev + 1)).toISOString()
}

function enqueue(ids: string[]): Promise<unknown> {
  if (ids.length === 0) return Promise.resolve()
  return db.outbox.bulkAdd(ids.map((entityId): OutboxEntry => ({ entity: 'sets', entityId })))
}

function validate(edit: SetEdit): void {
  if (!Number.isInteger(edit.reps) || edit.reps < 1 || edit.reps > 999) {
    throw new PlanError('invalid_reps')
  }
  const w = edit.weightKg
  if (!Number.isFinite(w) || w < 0 || w > 999.99 || Math.abs(toCents(w) - w * 100) > 1e-6) {
    throw new PlanError('invalid_weight')
  }
}

const slotSets = async (workoutId: string, exerciseOrder: number): Promise<SetRecord[]> =>
  (await db.sets.where('[workoutId+exerciseOrder]').equals([workoutId, exerciseOrder]).toArray())
    .filter(isActive)
    .sort((a, b) => a.setNumber - b.setNumber)

export class SetsChangedError extends Error {}

export function assertCurrentSets(active: SetRecord[], expected?: readonly SetRecord[]): void {
  if (!expected) return
  const byId = new Map(expected.map((set) => [set.id, set]))
  if (active.length !== expected.length || active.some((set) => {
    const original = byId.get(set.id)
    return !original || set.updatedAt !== original.updatedAt || set.reps !== original.reps ||
      set.weightKg !== original.weightKg || set.setNumber !== original.setNumber ||
      set.exerciseId !== original.exerciseId
  })) throw new SetsChangedError()
}

/**
 * Applies edits and removals to one exercise slot of a (past) day, renumbering the
 * remaining sets 1..n. Only the rows that changed are rewritten and queued. Invalid
 * values reject with `PlanError` before anything is written.
 */
export async function updateExerciseSets(input: UpdateExerciseSetsInput): Promise<EditResult> {
  const now = input.now ?? nowIso()
  for (const edit of input.edits) validate(edit)
  const editById = new Map(input.edits.map((e) => [e.id, e]))
  const removed = new Set(input.removeIds)

  return db.transaction('rw', [db.sets, db.outbox], async () => {
    const active = await slotSets(input.workoutId, input.exerciseOrder)
    assertCurrentSets(active, input.expected)
    const snapshot: SetRecord[] = []
    const rows: SetRecord[] = []
    let number = 0
    for (const set of active) {
      if (removed.has(set.id)) {
        const updatedAt = bump(set.updatedAt, now)
        snapshot.push(set)
        rows.push({ ...set, updatedAt, deletedAt: updatedAt })
        continue
      }
      number += 1
      const edit = editById.get(set.id)
      const reps = edit?.reps ?? set.reps
      const weightKg = edit?.weightKg ?? set.weightKg
      if (set.setNumber === number && set.reps === reps && set.weightKg === weightKg) continue
      snapshot.push(set)
      rows.push({ ...set, setNumber: number, reps, weightKg, updatedAt: bump(set.updatedAt, now) })
    }
    await db.sets.bulkPut(rows)
    await enqueue(rows.map((r) => r.id))
    return { snapshot, emptied: number === 0 }
  })
}

/** Soft-deletes every active set of the slot (the `exercises` row stays). */
export async function removeExerciseSets(
  workoutId: string,
  exerciseOrder: number,
  now: Timestamp = nowIso(),
  expected?: readonly SetRecord[],
): Promise<SetRecord[]> {
  return db.transaction('rw', [db.sets, db.outbox], async () => {
    const active = await slotSets(workoutId, exerciseOrder)
    assertCurrentSets(active, expected)
    const rows = active.map((s) => {
      const updatedAt = bump(s.updatedAt, now)
      return { ...s, updatedAt, deletedAt: updatedAt }
    })
    await db.sets.bulkPut(rows)
    await enqueue(rows.map((r) => r.id))
    return active
  })
}

/** Writes the snapshot rows back (values, `setNumber`, `deletedAt`) with a newer `updatedAt`. */
export async function restoreSets(snapshot: SetRecord[], now: Timestamp = nowIso()): Promise<void> {
  await db.transaction('rw', [db.sets, db.outbox], async () => {
    const current = await db.sets.bulkGet(snapshot.map((s) => s.id))
    const rows = snapshot.map((s, i) => ({
      ...s,
      updatedAt: bump(current[i]?.updatedAt ?? s.updatedAt, now),
    }))
    await db.sets.bulkPut(rows)
    await enqueue(rows.map((r) => r.id))
  })
}
