// Local workout plan (ADR-12, docs/specs/treino-plano-antecipado.md section 3.3).
// Planned exercises live only in the `plan` table: they never touch the outbox and the
// deterministic UUIDv5 ids are computed only when the first set is registered.
import { exerciseId as makeExerciseId, newSetId, workoutId as makeWorkoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { classifyNewSet } from '@/domain/recordEvents'
import { toCents } from '@/domain/weight'
import { db } from './dexie'
import { exerciseEventFacts } from './recordEventsQueries'
import type { NewRecordInfo } from './saveWithRecords'
import type { Category, LocalDate, OutboxEntry, PlanRecord, SetRecord, Timestamp } from './types'

export const MAX_DAY_EXERCISES = 20
export const MAX_SETS_PER_EXERCISE = 10
const MAX_NAME_LENGTH = 80

export type PlanErrorCode =
  | 'empty_name'
  | 'duplicate'
  | 'day_limit'
  | 'invalid_reps'
  | 'invalid_weight'
  | 'set_limit'
  | 'slot_changed'

/** Business-rule failure; the UI maps `code` to the pt-BR message. */
export class PlanError extends Error {
  constructor(
    readonly code: PlanErrorCode,
    message: string = code,
  ) {
    super(message)
    this.name = 'PlanError'
  }
}

const nowIso = (): Timestamp => new Date().toISOString()
const isActive = (row: { deletedAt: Timestamp | null }): boolean => row.deletedAt === null
const planId = (date: LocalDate, nameNorm: string): string => `${date}:${nameNorm}`
const cleanName = (name: string): string =>
  name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim()

function enqueue(entity: OutboxEntry['entity'], ids: string[]): Promise<unknown> {
  if (ids.length === 0) return Promise.resolve()
  return db.outbox.bulkAdd(ids.map((entityId): OutboxEntry => ({ entity, entityId })))
}

async function daySets(workoutId: string): Promise<SetRecord[]> {
  return (await db.sets.where('workoutId').equals(workoutId).toArray()).filter(isActive)
}

/**
 * Next free `exerciseOrder` of the day: max over active sets and plan rows, plus one.
 * Gaps are fine (the server accepts 0..9999 and everything is sorted, never indexed).
 */
export async function nextOrder(workoutId: string, date: LocalDate): Promise<number> {
  const [sets, plan] = await Promise.all([
    daySets(workoutId),
    db.plan.where('date').equals(date).toArray(),
  ])
  const orders = [...sets.map((s) => s.exerciseOrder), ...plan.map((p) => p.exerciseOrder)]
  return orders.length === 0 ? 0 : Math.max(...orders) + 1
}

export interface PlanExerciseInput {
  /** Needed to derive the workout id and detect exercises that already have sets today. */
  userId: string
  date: LocalDate
  name: string
  category: Category
  now?: Timestamp
}

/** A1: adds an exercise to the day plan. Touches only `plan`. */
export async function planExercise(input: PlanExerciseInput): Promise<PlanRecord> {
  const name = cleanName(input.name)
  if (name === '') throw new PlanError('empty_name')
  const nameNorm = normalize(name)
  const { date } = input
  const wid = makeWorkoutId(input.userId, date)

  return db.transaction('rw', [db.plan, db.sets], async () => {
    const id = planId(date, nameNorm)
    const sets = await daySets(wid)
    const planned = await db.plan.where('date').equals(date).toArray()

    const duplicate =
      planned.some((p) => p.id === id) ||
      sets.some((s) => s.exerciseId === makeExerciseId(input.userId, name))
    if (duplicate) throw new PlanError('duplicate')

    const slots = new Set(sets.map((s) => s.exerciseOrder))
    if (slots.size + planned.length >= MAX_DAY_EXERCISES) throw new PlanError('day_limit')

    const orders = [...slots, ...planned.map((p) => p.exerciseOrder)]
    const record: PlanRecord = {
      id,
      date,
      name,
      nameNorm,
      category: input.category,
      exerciseOrder: orders.length === 0 ? 0 : Math.max(...orders) + 1,
      createdAt: input.now ?? nowIso(),
    }
    await db.plan.add(record)
    return record
  })
}

/** Planned (empty) exercises of the day, ordered by `exerciseOrder`. */
export async function listPlan(date: LocalDate): Promise<PlanRecord[]> {
  return db.plan
    .where('[date+exerciseOrder]')
    .between([date, -Infinity], [date, Infinity], true, true)
    .toArray()
}

/** A2: swaps the order with the neighbouring planned row; no-op at the edges. Sets never move. */
export async function movePlanned(input: {
  date: LocalDate
  nameNorm: string
  direction: 'up' | 'down'
}): Promise<void> {
  await db.transaction('rw', db.plan, async () => {
    const rows = await listPlan(input.date)
    const index = rows.findIndex((r) => r.id === planId(input.date, input.nameNorm))
    const current = rows[index]
    const other = rows[index + (input.direction === 'up' ? -1 : 1)]
    if (!current || !other) return
    await db.plan.bulkPut([
      { ...current, exerciseOrder: other.exerciseOrder },
      { ...other, exerciseOrder: current.exerciseOrder },
    ])
  })
}

/** A3: deletes a planned row and returns it for Undo; `undefined` if it was not there. */
export async function removePlanned(input: {
  date: LocalDate
  nameNorm: string
}): Promise<PlanRecord | undefined> {
  const id = planId(input.date, input.nameNorm)
  return db.transaction('rw', db.plan, async () => {
    const record = await db.plan.get(id)
    if (record) await db.plan.delete(id)
    return record
  })
}

async function canRestoreSource(record: PlanRecord) {
  return !record.aiPlanId || (await db.workoutPlans.get(record.aiPlanId))?.status === 'planned'
}

/** Undo of `removePlanned`: restores the row while the exercise and the plan are still eligible. */
export async function restorePlanned(record: PlanRecord, userId: string): Promise<boolean> {
  return db.transaction('rw', [db.plan, db.sets, db.workoutPlans], async () => {
    if (!(await canRestoreSource(record)) || await db.plan.get(record.id)) return false
    const exerciseId = makeExerciseId(userId, record.name)
    const sets = await daySets(makeWorkoutId(userId, record.date))
    if (sets.some((s) => s.exerciseId === exerciseId)) return false
    await db.plan.put(record)
    return true
  })
}

export interface RegisterSetInput {
  userId: string
  date: LocalDate
  item: { exerciseOrder: number; name: string; category: Category }
  reps: number
  weightKg: number
  now?: Timestamp
}

export interface RegisterSetResult {
  setId: string
  setNumber: number
  /** Present when this was the first set of a planned exercise; pass it to `undoRegisterSet`. */
  restorePlan?: PlanRecord
  /** Set when this set is a "Novo RP!" (strictly heavier than every previous set). */
  record: NewRecordInfo | null
}

/**
 * A5: registers one set. In a single transaction: upserts the exercise and the workout (queued
 * only when created or changed), writes the set with `setNumber` = max active + 1 computed here,
 * queues it, and removes the planned row if this is the first set of the slot.
 */
export async function registerSet(input: RegisterSetInput): Promise<RegisterSetResult> {
  const { reps, weightKg } = input
  if (!Number.isInteger(reps) || reps < 1 || reps > 999) throw new PlanError('invalid_reps')
  if (
    !Number.isFinite(weightKg) ||
    weightKg < 0 ||
    weightKg > 999.99 ||
    Math.abs(weightKg * 100 - Math.round(weightKg * 100)) > 1e-6
  ) {
    throw new PlanError('invalid_weight')
  }

  const now = input.now ?? nowIso()
  const name = cleanName(input.item.name)
  const nameNorm = normalize(name)
  const exerciseId = makeExerciseId(input.userId, name)
  const workoutId = makeWorkoutId(input.userId, input.date)
  const { category } = input.item
  const plannedId = planId(input.date, nameNorm)

  return db.transaction('rw', [db.exercises, db.workouts, db.sets, db.outbox, db.plan], async () => {
    let { exerciseOrder } = input.item
    let slot = (
      await db.sets.where('[workoutId+exerciseOrder]').equals([workoutId, exerciseOrder]).toArray()
    ).filter(isActive)
    if (slot.some((set) => set.exerciseId !== exerciseId)) {
      const planned = await db.plan.get(plannedId)
      if (!planned) throw new PlanError('slot_changed')
      const current = await daySets(workoutId)
      if (current.some((set) => set.exerciseId === exerciseId)) throw new PlanError('slot_changed')
      if (new Set(current.map((set) => set.exerciseOrder)).size >= MAX_DAY_EXERCISES) {
        throw new PlanError('day_limit')
      }
      exerciseOrder = await nextOrder(workoutId, input.date)
      slot = []
    }
    if (slot.length >= MAX_SETS_PER_EXERCISE) throw new PlanError('set_limit')

    const stored = await db.exercises.get(exerciseId)
    if (
      !stored ||
      stored.deletedAt !== null ||
      stored.name !== name ||
      stored.category !== category
    ) {
      await db.exercises.put({ id: exerciseId, name, nameNorm, category, updatedAt: now, deletedAt: null })
      await enqueue('exercises', [exerciseId])
    }

    const storedWorkout = await db.workouts.get(workoutId)
    if (!storedWorkout || storedWorkout.deletedAt !== null) {
      await db.workouts.put({ id: workoutId, date: input.date, updatedAt: now, deletedAt: null })
      await enqueue('workouts', [workoutId])
    }

    const setNumber = slot.reduce((max, s) => Math.max(max, s.setNumber), 0) + 1
    const setId = newSetId()
    await db.sets.put({
      id: setId,
      workoutId,
      exerciseId,
      exerciseOrder,
      setNumber,
      reps,
      weightKg,
      updatedAt: now,
      deletedAt: null,
    })
    await enqueue('sets', [setId])

    // A set already in this slot precedes the new set. A tie rules out a new record.
    const weightCents = toCents(weightKg)
    const canBreakRecord = weightCents > 0 && !slot.some(
      (set) => set.exerciseId === exerciseId && toCents(set.weightKg) >= weightCents,
    )
    const history = canBreakRecord ? await exerciseEventFacts(exerciseId) : []
    const fact = history.find((f) => f.id === setId)
    const verdict = fact ? classifyNewSet(history, fact) : undefined
    const record: NewRecordInfo | null =
      verdict?.kind === 'new' && verdict.previous
        ? {
            exerciseId,
            exerciseName: name,
            category,
            previousKg: verdict.previous.weightKg,
            newKg: weightKg,
          }
        : null

    let restorePlan: PlanRecord | undefined
    if (slot.length === 0) {
      restorePlan = await db.plan.get(plannedId)
      if (restorePlan) await db.plan.delete(restorePlan.id)
    }
    return { setId, setNumber, record, ...(restorePlan ? { restorePlan } : {}) }
  })
}

/**
 * A6: soft-deletes the set (queued) and, when it was the first of a planned exercise, puts the
 * planned row back. The exercise and workout already created stay (harmless: no active sets).
 */
export async function undoRegisterSet(input: {
  setId: string
  restorePlan?: PlanRecord
  now?: Timestamp
}): Promise<void> {
  const now = input.now ?? nowIso()
  await db.transaction('rw', [db.sets, db.outbox, db.plan, db.workoutPlans], async () => {
    const set = await db.sets.get(input.setId)
    if (set && isActive(set)) {
      await db.sets.put({ ...set, updatedAt: now, deletedAt: now })
      await enqueue('sets', [set.id])
    }
    const record = input.restorePlan
    if (record && await canRestoreSource(record) && !(await db.plan.get(record.id))) await db.plan.put(record)
  })
}

/** A9: drops planned rows of past days. Silent on failure (nothing depends on it). */
export async function purgeStalePlan(today: LocalDate): Promise<void> {
  try {
    await db.plan.where('date').below(today).delete()
  } catch (error) {
    console.error('purgeStalePlan failed', error)
  }
}
