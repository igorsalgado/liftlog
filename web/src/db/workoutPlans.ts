import {
  completeWorkout,
  decideWorkoutPlan,
  type CompletionEvidence,
  type PlanExercise,
  type WorkoutPlan,
} from '@/api/workoutPlans'
import { ApiError } from '@/api/client'
import { exerciseId, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import type { TreinoDB } from './dexie'
import { MAX_DAY_EXERCISES } from './plan'
import type { DayView, PlanRecord } from './types'

export interface CachedWorkoutPlan extends WorkoutPlan {
  imported?: boolean
  slotsNeeded?: number
}

export interface LocalCompletion extends CompletionEvidence {
  operationId: string
  plan?: { id: string; revision: number }
  state: 'pending' | 'completed' | 'error'
  error?: string
}

export function matchingExercises(day: DayView | null, plan?: WorkoutPlan) {
  const names = plan ? new Set(plan.payload.exercises.map((item) => normalize(item.name))) : undefined
  return (day?.exercises ?? []).filter((item) => !names || names.has(item.exercise.nameNorm))
}

async function additionsFor(database: TreinoDB, owner: string, date: string, exercises: PlanExercise[]) {
  const wid = workoutId(owner, date)
  const [sets, planned, catalog] = await Promise.all([
    database.sets.where('workoutId').equals(wid).filter((set) => set.deletedAt === null).toArray(),
    database.plan.where('date').equals(date).toArray(),
    database.exercises.bulkGet(exercises.map(({ name }) => exerciseId(owner, name))),
  ])
  const activeIds = new Set(sets.map(({ exerciseId }) => exerciseId))
  const plannedByName = new Map(planned.map((record) => [record.nameNorm, record]))
  const usedSlots = new Set(sets.map(({ exerciseOrder }) => exerciseOrder))
  let order = Math.max(-1, ...usedSlots, ...planned.map(({ exerciseOrder }) => exerciseOrder))
  const additions: PlanRecord[] = []
  const preview = exercises.map((item, index) => {
    const nameNorm = normalize(item.name)
    const existing = catalog[index]
    const local = plannedByName.get(nameNorm)
    const used = Boolean(local) || activeIds.has(exerciseId(owner, item.name))
    const registered = existing?.deletedAt === null ? existing : undefined
    const { name, category } = registered ?? local ?? item
    if (!used) {
      additions.push({
        id: `${date}:${nameNorm}`, date, name, nameNorm, category,
        exerciseOrder: ++order, createdAt: new Date().toISOString(),
      })
    }
    return { name, category, used }
  })
  const occupied = usedSlots.size + planned.filter(({ name }) => !activeIds.has(exerciseId(owner, name))).length
  return { additions, preview, slotsNeeded: Math.max(0, occupied + additions.length - MAX_DAY_EXERCISES) }
}

export function previewWorkoutPlan(database: TreinoDB, owner: string, date: string, exercises: PlanExercise[]) {
  return database.transaction('r', [database.sets, database.plan, database.exercises],
    () => additionsFor(database, owner, date, exercises))
}

export async function cacheWorkoutPlan(database: TreinoDB, owner: string, today: string, incoming: WorkoutPlan) {
  return database.transaction('rw', [database.workoutPlans, database.plan, database.exercises, database.sets], async () => {
    const current = await database.workoutPlans.get(incoming.id)
    if (current?.revision === incoming.revision && (current.imported || current.status !== 'planned')) return current
    if (current && current.revision > incoming.revision) return current
    const plan: CachedWorkoutPlan = { ...incoming, imported: current?.imported }
    if (incoming.status === 'completed' || incoming.status === 'discarded') {
      await database.plan.where('aiPlanId').equals(incoming.id).delete()
    } else if (incoming.status === 'planned' && incoming.planned_date && incoming.planned_date >= today && !plan.imported) {
      const { additions, slotsNeeded } = await additionsFor(database, owner, incoming.planned_date, incoming.payload.exercises)
      if (slotsNeeded === 0) {
        await database.plan.bulkAdd(additions.map((row) => ({ ...row, aiPlanId: incoming.id })))
        plan.imported = true
      } else {
        plan.slotsNeeded = slotsNeeded
      }
    }
    if (!current || JSON.stringify(current) !== JSON.stringify(plan)) await database.workoutPlans.put(plan)
    return plan
  })
}

export async function saveCompletion(database: TreinoDB, evidence: CompletionEvidence, plan?: WorkoutPlan) {
  await database.transaction('rw', database.workoutCompletions, async () => {
    const current = await database.workoutCompletions.get(evidence.workout_id)
    if (current && current.state !== 'error') return
    await database.workoutCompletions.put({
      ...evidence, operationId: crypto.randomUUID(), state: 'pending',
      plan: plan ? { id: plan.id, revision: plan.revision } : undefined,
    })
  })
}

async function settleCompletion(database: TreinoDB, item: LocalCompletion, state: 'completed' | 'error', error?: string) {
  await database.transaction('rw', database.workoutCompletions, async () => {
    const current = await database.workoutCompletions.get(item.workout_id)
    if (current?.operationId === item.operationId && current.state === 'pending') {
      await database.workoutCompletions.put({ ...item, state, error })
    }
  })
}

export async function flushWorkoutCompletions(database: TreinoDB, owner: string, signal: AbortSignal) {
  const pending = await database.workoutCompletions.where('state').equals('pending').toArray()
  for (const item of pending) {
    if (signal.aborted) return
    const { workout_id, set_ids, plan } = item
    // Edits made during this pass may still be waiting in the regular outbox.
    if (await database.outbox.where('entityId').anyOf(set_ids).count()) continue
    try {
      if (plan) {
        const updated = await decideWorkoutPlan(owner, plan.id, 'complete', {
          workout_id, set_ids, revision: plan.revision,
        }, signal)
        if (signal.aborted) return
        // A terminal plan only needs cleanup. The date is irrelevant for that update.
        await cacheWorkoutPlan(database, owner, '', updated)
      } else {
        await completeWorkout(owner, { workout_id, set_ids }, signal)
      }
      if (!signal.aborted) await settleCompletion(database, item, 'completed')
    } catch (error) {
      if (signal.aborted) return
      // Let the established sync engine handle failures that can be retried and expired sessions.
      if (!(error instanceof ApiError) || error.status === 0 || error.status === 401
        || error.status === 429 || error.status >= 500) throw error
      await settleCompletion(database, item, 'error', error.detail)
    }
  }
}
