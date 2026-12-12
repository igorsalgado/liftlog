// Repeat exercises from a previous workout as today's plan.
// Touches only the local `plan` table (ADR-12): nothing goes through the outbox.
import { addDays } from '@/domain/dates'
import { exerciseId as makeExerciseId, workoutId as makeWorkoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { workoutTitle } from '@/domain/workoutTitle'
import { db } from './dexie'
import { MAX_DAY_EXERCISES } from './plan'
import { historyPage, listDay } from './repositories'
import type { Category, DayView, LocalDate, PlanRecord } from './types'

export const MAX_REPEAT_SOURCES = 5
const PAGE = 20

const isActive = (row: { deletedAt: string | null }): boolean => row.deletedAt === null

export interface RepeatSource {
  workoutId: string
  date: LocalDate
  /** Calculated workout title, also used to tell distinct workouts apart. */
  title: string
  exercises: Array<{ name: string; category: Category; exerciseOrder: number }>
}

function toRepeatSource(day: DayView): RepeatSource {
  const seen = new Set<string>()
  const exercises: RepeatSource['exercises'] = []
  for (const slot of day.exercises) {
    if (seen.has(slot.exercise.nameNorm)) continue
    seen.add(slot.exercise.nameNorm)
    exercises.push({
      name: slot.exercise.name,
      category: slot.exercise.category,
      exerciseOrder: slot.exerciseOrder,
    })
  }
  const title = workoutTitle(exercises.map((e) => e.category))
  return { workoutId: day.workout.id, date: day.workout.date, title, exercises }
}

/** Suggest exactly three days earlier and keep the history picker available when needed. */
export async function repeatPreview(before: LocalDate) {
  const target = addDays(before, -3)
  const { days, next } = await historyPage({}, before, 1)
  const latest = days[0]
  if (!latest) return { source: null, mayHaveOthers: false }
  if (latest.workout.date === target) {
    return { source: toRepeatSource(latest), mayHaveOthers: next !== null }
  }
  if (latest.workout.date < target) return { source: null, mayHaveOthers: true }

  const { days: matches } = await historyPage({ from: target, to: target }, undefined, 1)
  return { source: matches[0] ? toRepeatSource(matches[0]) : null, mayHaveOthers: true }
}

/**
 * A1.1: most recent workouts before `before` that have active sets, one per distinct title,
 * newest first. Reads the date index in pages.
 */
export async function listRepeatSources(
  before: LocalDate,
  limit = MAX_REPEAT_SOURCES,
): Promise<RepeatSource[]> {
  const found: RepeatSource[] = []
  const titles = new Set<string>()
  let cursor: LocalDate | null = before
  while (cursor !== null && found.length < limit) {
    const page = await historyPage({}, cursor, PAGE)
    for (const day of page.days) {
      const source = toRepeatSource(day)
      if (titles.has(source.title)) continue
      titles.add(source.title)
      found.push(source)
      if (found.length >= limit) break
    }
    cursor = page.next
  }
  return found
}

export interface RepeatResult {
  added: PlanRecord[]
  skippedDuplicate: number
  skippedLimit: number
}

/**
 * A1.2: copies the exercises of `sourceWorkoutId` (name, current category, order) into today's
 * plan. Same duplicate and day-limit rules as `planExercise`; one transaction.
 */
export async function repeatWorkout(input: {
  userId: string
  date: LocalDate
  sourceWorkoutId: string
}): Promise<RepeatResult> {
  const { userId, date } = input
  const wid = makeWorkoutId(userId, date)
  const source = await listDay(input.sourceWorkoutId)
  const result: RepeatResult = { added: [], skippedDuplicate: 0, skippedLimit: 0 }
  if (!source) return result

  return db.transaction('rw', [db.plan, db.sets], async () => {
    const sets = (await db.sets.where('workoutId').equals(wid).toArray()).filter(isActive)
    const planned = await db.plan.where('date').equals(date).toArray()
    const setExercises = new Set(sets.map((s) => s.exerciseId))
    const plannedIds = new Set(planned.map((p) => p.id))
    const orders = [...sets.map((s) => s.exerciseOrder), ...planned.map((p) => p.exerciseOrder)]
    const slots = new Set(sets.map((s) => s.exerciseOrder))
    let planCount = planned.length
    let nextOrder = orders.length === 0 ? 0 : Math.max(...orders) + 1
    const seen = new Set<string>()
    const now = new Date().toISOString()

    for (const slot of source.exercises) {
      const { name, nameNorm, category } = slot.exercise
      if (seen.has(nameNorm)) continue
      seen.add(nameNorm)
      const id = `${date}:${nameNorm}`
      if (plannedIds.has(id) || setExercises.has(makeExerciseId(userId, name))) {
        result.skippedDuplicate++
        continue
      }
      if (slots.size + planCount >= MAX_DAY_EXERCISES) {
        result.skippedLimit++
        continue
      }
      const record: PlanRecord = {
        id,
        date,
        name,
        nameNorm: nameNorm || normalize(name),
        category,
        exerciseOrder: nextOrder++,
        createdAt: now,
      }
      await db.plan.add(record)
      plannedIds.add(id)
      planCount++
      result.added.push(record)
    }
    return result
  })
}

/**
 * A1.3: removes the rows created by `repeatWorkout` that are still empty. Returns how many
 * stayed because the exercise already got sets.
 */
export async function undoRepeat(added: PlanRecord[], userId: string): Promise<number> {
  if (added.length === 0) return 0
  return db.transaction('rw', [db.plan, db.sets], async () => {
    const date = added[0].date
    const sets = (await db.sets.where('workoutId').equals(makeWorkoutId(userId, date)).toArray()).filter(
      isActive,
    )
    const withSets = new Set(sets.map((s) => s.exerciseId))
    let kept = 0
    for (const record of added) {
      if (withSets.has(makeExerciseId(userId, record.name))) {
        kept++
        continue
      }
      await db.plan.delete(record.id)
    }
    return kept
  })
}
