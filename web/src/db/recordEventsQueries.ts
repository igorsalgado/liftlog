import type { EventFact } from '@/domain/recordEvents'
import { db } from './dexie'

/** Active sets of one exercise (on active workouts) as detection facts. */
export async function exerciseEventFacts(exerciseId: string): Promise<EventFact[]> {
  const sets = (await db.sets.where('exerciseId').equals(exerciseId).toArray()).filter(
    (s) => s.deletedAt === null,
  )
  const workouts = await db.workouts.bulkGet([...new Set(sets.map((s) => s.workoutId))])
  const dates = new Map<string, string>()
  for (const w of workouts) if (w && w.deletedAt === null) dates.set(w.id, w.date)
  const facts: EventFact[] = []
  for (const s of sets) {
    const date = dates.get(s.workoutId)
    if (date === undefined) continue
    facts.push({
      id: s.id,
      exerciseId: s.exerciseId,
      date,
      exerciseOrder: s.exerciseOrder,
      setNumber: s.setNumber,
      weightKg: s.weightKg,
    })
  }
  return facts
}
