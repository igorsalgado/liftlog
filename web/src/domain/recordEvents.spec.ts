// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFixtureJson } from '@/testing/sharedFixtures'
import { classifyNewSet, newRecordSets, recordsAdded, type EventFact } from './recordEvents'
import { recordsBrokenOn, type SetFact } from './records'

type RawSet = [id: string, date: string, exerciseOrder: number, setNumber: number, weightKg: number]

interface Fixture {
  classification: {
    name: string
    sets: RawSet[]
    expected: Record<string, { kind: 'first' | 'new' | 'none'; previousKg?: number }>
  }[]
  added: { name: string; before: RawSet[]; after: RawSet[]; expected: string[] }[]
}

const fixture = readFixtureJson<Fixture>('record_events.json')

const toFacts = (sets: RawSet[]): EventFact[] =>
  sets.map(([id, date, exerciseOrder, setNumber, weightKg]) => ({
    id,
    exerciseId: 'ex',
    date,
    exerciseOrder,
    setNumber,
    weightKg,
  }))

describe('classifyNewSet (shared fixture record_events.json)', () => {
  for (const c of fixture.classification) {
    it(`${c.name}: every set is classified as expected, in any input order`, () => {
      const facts = toFacts(c.sets)
      for (const input of [facts, [...facts].reverse()]) {
        for (const fact of facts) {
          const want = c.expected[fact.id]
          const got = classifyNewSet(input, fact)
          expect(got.kind, fact.id).toBe(want.kind)
          if (want.kind === 'new') expect(got.previous?.weightKg, fact.id).toBe(want.previousKg)
          else expect(got.previous).toBeUndefined()
        }
      }
    })

    it(`${c.name}: newRecordSets lists exactly the "new" sets`, () => {
      const want = Object.entries(c.expected)
        .filter(([, v]) => v.kind === 'new')
        .map(([id]) => id)
      expect([...newRecordSets(toFacts(c.sets))].sort()).toEqual(want.sort())
    })
  }
})

describe('recordsAdded (shared fixture record_events.json)', () => {
  for (const c of fixture.added) {
    it(c.name, () => {
      const added = recordsAdded(toFacts(c.before), toFacts(c.after)).map((f) => f.id)
      expect(added.sort()).toEqual([...c.expected].sort())
    })
  }
})

describe('classifyNewSet details', () => {
  const fact = (id: string, date: string, kg: number, setNumber = 1, order = 0): EventFact => ({
    id,
    exerciseId: 'ex',
    date,
    exerciseOrder: order,
    setNumber,
    weightKg: kg,
  })

  it('ignores the candidate itself and later sets', () => {
    const history = [fact('a', '2026-12-01', 40), fact('b', '2026-12-05', 50), fact('c', '2026-12-09', 90)]
    expect(classifyNewSet(history, history[1])).toEqual({
      kind: 'new',
      previous: { weightKg: 40, date: '2026-12-01' },
    })
  })

  it('breaks same-slot ties by set number, then by id', () => {
    const history = [fact('z', '2026-12-05', 50, 1), fact('a', '2026-12-05', 55, 2), fact('b', '2026-12-01', 40)]
    // z (set 1) comes before a (set 2): a is heavier than z and b.
    expect(classifyNewSet(history, history[1]).kind).toBe('new')
    // Same position: the id decides who is earlier.
    const twins = [fact('b', '2026-12-05', 60), fact('a', '2026-12-05', 60), fact('p', '2026-12-01', 50)]
    expect(classifyNewSet(twins, twins[1]).kind).toBe('new') // a < b: a is first, beats 50
    expect(classifyNewSet(twins, twins[0]).kind).toBe('none') // b ties with a
  })

  it('accepts any iterable (a Set)', () => {
    const base = fact('a', '2026-12-01', 40)
    const cand = fact('b', '2026-12-05', 41)
    expect(classifyNewSet(new Set([base]), cand).kind).toBe('new')
  })

  it('an empty history is the first session', () => {
    expect(classifyNewSet([], fact('a', '2026-12-05', 40))).toEqual({ kind: 'first' })
  })
})

describe('equivalence with recordsBrokenOn on the shared workouts fixtures', () => {
  interface WorkoutsFixture {
    workouts: { date: string; exercises: { name: string; sets: [number, number][] }[] }[]
  }

  for (const file of ['workouts_multi.json', 'workouts_2026-12-07.json']) {
    it(`${file}: a day is an RP <=> first day of the exercise or has a "new" set (M2.1)`, () => {
      const { workouts } = readFixtureJson<WorkoutsFixture>(file)
      const timeline = new Map<string, EventFact[]>()
      const setFacts: SetFact[] = []
      let tick = 0
      for (const workout of workouts) {
        workout.exercises.forEach((exercise, order) => {
          exercise.sets.forEach(([reps, weightKg], index) => {
            const id = `${workout.date}:${order}:${index + 1}`
            const list = timeline.get(exercise.name) ?? []
            list.push({
              id,
              exerciseId: exercise.name,
              date: workout.date,
              exerciseOrder: order,
              setNumber: index + 1,
              weightKg,
            })
            timeline.set(exercise.name, list)
            tick += 1
            setFacts.push({
              id,
              exerciseId: exercise.name,
              date: workout.date,
              createdAt: new Date(Date.UTC(2026, 11, 1) + tick * 1000).toISOString(),
              reps,
              weightKg,
            })
          })
        })
      }

      let checked = 0
      for (const workout of workouts) {
        const broken = recordsBrokenOn(setFacts, workout.date)
        for (const exercise of workout.exercises) {
          const facts = timeline.get(exercise.name) as EventFact[]
          const firstDay = facts.every((f) => f.date >= workout.date)
          const news = newRecordSets(facts)
          const hasNew = facts.some((f) => f.date === workout.date && news.has(f.id))
          expect(broken.has(exercise.name), `${workout.date} ${exercise.name}`).toBe(firstDay || hasNew)
          checked += 1
        }
      }
      expect(checked).toBeGreaterThan(0)
    })
  }
})
