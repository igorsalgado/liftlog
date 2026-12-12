import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkoutPlan } from '@/api/workoutPlans'
import { exerciseId } from '@/domain/ids'
import { TreinoDB } from './dexie'
import { cacheWorkoutPlan, saveCompletion } from './workoutPlans'

const owner = '11111111-1111-4111-8111-111111111111'
const date = '2026-12-12'
const instant = '2026-12-12T18:30:00.000Z'
const accepted: WorkoutPlan = {
  id: 'plan-1', source: 'ai', status: 'planned', schema_version: 1,
  suggested_date: date, planned_date: date, workout_id: null,
  created_at: instant, completed_at: null, revision: 2,
  payload: { name: 'Peito e costas', exercises: [
    { name: 'Supino reto', category: 'peito' }, { name: 'Remada', category: 'costas' },
  ] },
}

let database: TreinoDB
beforeEach(() => { database = new TreinoDB('workout-plans-test') })
afterEach(async () => { await database.delete() })

describe('accepted workout plans', () => {
  it('retains manual exercises, uses existing catalog names and imports just once', async () => {
    await database.plan.add({
      id: `${date}:supino reto`, date, name: 'Supino reto', nameNorm: 'supino reto',
      category: 'peito', exerciseOrder: 0, createdAt: instant,
    })
    await database.exercises.add({
      id: exerciseId(owner, 'Remada'), name: 'REMADA', nameNorm: 'remada',
      category: 'ombro', updatedAt: instant, deletedAt: null,
    })
    await cacheWorkoutPlan(database, owner, date, accepted)
    expect(await database.plan.toArray()).toMatchObject([
      { name: 'REMADA', category: 'ombro', exerciseOrder: 1, aiPlanId: accepted.id },
      { name: 'Supino reto', exerciseOrder: 0 },
    ])

    await database.plan.delete(`${date}:remada`)
    await cacheWorkoutPlan(database, owner, date, accepted)
    expect(await database.plan.count()).toBe(1)
    await cacheWorkoutPlan(database, owner, date, { ...accepted, status: 'discarded', revision: 3, planned_date: null })
    await cacheWorkoutPlan(database, owner, date, accepted)
    expect(await database.plan.count()).toBe(1)
    expect((await database.workoutPlans.get(accepted.id))?.status).toBe('discarded')
  })

  it('waits for all needed slots and removes only imported rows after completion', async () => {
    await database.plan.bulkAdd(Array.from({ length: 19 }, (_, index) => ({
      id: `${date}:manual ${index}`, date, name: `Manual ${index}`, nameNorm: `manual ${index}`,
      category: 'peito' as const, exerciseOrder: index, createdAt: instant,
    })))
    const blocked = await cacheWorkoutPlan(database, owner, date, accepted)
    expect(blocked.slotsNeeded).toBe(1)
    expect(await database.plan.count()).toBe(19)
    await database.plan.delete(`${date}:manual 18`)
    const imported = await cacheWorkoutPlan(database, owner, date, accepted)
    expect(imported.imported).toBe(true)
    expect(await database.plan.count()).toBe(20)
    await cacheWorkoutPlan(database, owner, date, { ...accepted, status: 'completed', revision: 3, completed_at: instant })
    expect(await database.plan.count()).toBe(18)
  })
})

it('keeps the pending completion when the same workout is submitted twice', async () => {
  const evidence = { workout_id: 'workout-1', set_ids: ['set-1'] }
  await saveCompletion(database, evidence)
  const original = await database.workoutCompletions.get(evidence.workout_id)
  await saveCompletion(database, { ...evidence, set_ids: ['set-2'] })
  expect(await database.workoutCompletions.get(evidence.workout_id)).toEqual(original)
})
