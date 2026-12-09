// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFixtureJson } from '@/testing/sharedFixtures'
import type { Category } from './categories'
import {
  GAIN_LIMIT,
  categoryProgress,
  e1rm,
  exerciseProgress,
  formatProgress,
  groupSets,
  periodFrom,
  type PerfExercise,
  type PerfSet,
  type PerformancePeriod,
} from './performance'

interface Fixture {
  today: string
  cases: {
    name: string
    period: PerformancePeriod
    exercises: { id: string; name: string; category: Category; sets: Omit<PerfSet, 'exerciseId'>[] }[]
    expected: {
      category: Category
      progress: number
      display: string | null
      included: number
      withoutComparison: number
      volume: number
    }[]
  }[]
}

const fixture = readFixtureJson<Fixture>('category_progress.json')

const set = (date: string, reps: number, weightKg: number): PerfSet => ({
  exerciseId: 'x',
  date,
  reps,
  weightKg,
})
const ALL = { from: null, to: null }

describe('category progress (shared fixture category_progress.json)', () => {
  for (const c of fixture.cases) {
    it(c.name, () => {
      const exercises: PerfExercise[] = c.exercises.map(({ id, name, category }) => ({ id, name, category }))
      const sets = c.exercises.flatMap((e) => e.sets.map((s) => ({ ...s, exerciseId: e.id })))
      const result = categoryProgress(exercises, groupSets(sets), periodFrom(c.period, fixture.today))

      expect(result.map((r) => r.category)).toEqual(c.expected.map((r) => r.category))
      result.forEach((row, i) => {
        const want = c.expected[i]
        expect(row.progress, row.category).toBeCloseTo(want.progress, 9)
        expect(row.included, row.category).toBe(want.included)
        expect(row.withoutComparison, row.category).toBe(want.withoutComparison)
        expect(row.volume, row.category).toBeCloseTo(want.volume, 9)
        if (want.display !== null) expect(formatProgress(row.progress), row.category).toBe(want.display)
      })
    })
  }

  it('reproduces the owner example: Pernas +4,9% above Peito +2,6% (M5.3)', () => {
    const owner = fixture.cases.find((c) => c.name === 'owner_example')
    const shown = owner?.expected.slice(0, 2).map((r) => `${r.category} ${r.display}`)
    expect(shown).toEqual(['pernas +4,9%', 'peito +2,6%'])
  })
})

describe('e1rm', () => {
  it('uses Epley for 1..12 reps', () => {
    expect(e1rm(100, 5)).toBeCloseTo(116.6667, 4)
    expect(e1rm(200, 12)).toBeCloseTo(280, 9)
    expect(e1rm(80, 1)).toBeCloseTo(82.6667, 4)
  })

  it('is null beyond 12 reps, below 1 rep or without load', () => {
    expect(e1rm(50, 13)).toBeNull()
    expect(e1rm(50, 0)).toBeNull()
    expect(e1rm(0, 10)).toBeNull()
    expect(e1rm(-5, 10)).toBeNull()
    expect(e1rm(50, 2.5)).toBeNull()
  })
})

describe('periodFrom', () => {
  it('30 and 90 days end today and include both ends', () => {
    expect(periodFrom('30', '2026-12-08')).toEqual({ from: '2026-11-09', to: '2026-12-08' })
    expect(periodFrom('90', '2026-12-08')).toEqual({ from: '2026-09-10', to: '2026-12-08' })
  })

  it('crosses a year boundary and a leap day', () => {
    expect(periodFrom('30', '2027-01-10').from).toBe('2026-12-12')
    expect(periodFrom('30', '2028-03-01').from).toBe('2028-02-01')
  })

  it('"all" has no lower bound', () => {
    expect(periodFrom('all', '2026-12-08')).toEqual({ from: null, to: '2026-12-08' })
  })
})

describe('exerciseProgress', () => {
  it('needs two comparable sessions; one session is excluded but keeps its volume', () => {
    const r = exerciseProgress([set('2026-12-01', 10, 60), set('2026-12-01', 8, 62)], ALL)
    expect(r).toMatchObject({ included: false, gain: 0, sessions: 1 })
    expect(r.volume).toBeCloseTo(600 + 496, 9)
  })

  it('compares the best e1RM of the first and the last session', () => {
    const sets = [
      set('2026-12-01', 10, 60),
      set('2026-12-01', 10, 50), // worse set of the same session
      set('2026-12-03', 10, 90), // middle session is ignored
      set('2026-12-05', 10, 66),
    ]
    const r = exerciseProgress(sets, ALL)
    expect(r.included).toBe(true)
    expect(r.sessions).toBe(3)
    expect(r.gain).toBeCloseTo(Math.log(66 / 60), 9)
  })

  it('sets over 12 reps count in the volume but not in e1RM or sessions', () => {
    const sets = [set('2026-12-01', 10, 50), set('2026-12-02', 15, 40), set('2026-12-03', 10, 55)]
    const r = exerciseProgress(sets, ALL)
    expect(r.sessions).toBe(2)
    expect(r.volume).toBeCloseTo(500 + 600 + 550, 9)
    expect(r.gain).toBeCloseTo(Math.log(55 / 50), 9)
  })

  it('an exercise with only long or 0 kg sets is excluded', () => {
    expect(exerciseProgress([set('2026-12-01', 20, 30), set('2026-12-02', 20, 35)], ALL).included).toBe(false)
    const bodyweight = exerciseProgress([set('2026-12-01', 10, 0), set('2026-12-02', 12, 0)], ALL)
    expect(bodyweight).toMatchObject({ included: false, sessions: 0, volume: 0 })
  })

  it('a regression has a negative gain', () => {
    const r = exerciseProgress([set('2026-12-01', 10, 60), set('2026-12-05', 10, 54)], ALL)
    expect(r.gain).toBeLessThan(0)
    expect(r.gain).toBeCloseTo(Math.log(54 / 60), 9)
  })

  it('clamps the gain to +-ln 1,5', () => {
    const up = exerciseProgress([set('2026-12-01', 10, 10), set('2026-12-05', 10, 400)], ALL)
    const down = exerciseProgress([set('2026-12-01', 10, 400), set('2026-12-05', 10, 10)], ALL)
    expect(up.gain).toBe(GAIN_LIMIT)
    expect(down.gain).toBe(-GAIN_LIMIT)
    expect(GAIN_LIMIT).toBeCloseTo(0.405465, 6)
  })

  it('period bounds are inclusive and sets outside do not count at all', () => {
    const sets = [
      set('2026-11-08', 10, 40),
      set('2026-11-09', 10, 50),
      set('2026-12-08', 10, 55),
      set('2026-12-09', 10, 99),
    ]
    const r = exerciseProgress(sets, { from: '2026-11-09', to: '2026-12-08' })
    expect(r.sessions).toBe(2)
    expect(r.gain).toBeCloseTo(Math.log(55 / 50), 9)
    expect(r.volume).toBeCloseTo(500 + 550, 9)
  })
})

describe('categoryProgress', () => {
  const squat: PerfExercise = { id: 'sq', name: 'Agachamento', category: 'pernas' }
  const press: PerfExercise = { id: 'pr', name: 'Supino', category: 'peito' }
  const bySets = (entries: [string, PerfSet[]][]) => new Map(entries)
  const twoSessions = (id: string, a: number, b: number): PerfSet[] => [
    { exerciseId: id, date: '2026-12-01', reps: 10, weightKg: a },
    { exerciseId: id, date: '2026-12-05', reps: 10, weightKg: b },
  ]

  it('always returns the 5 categories, in the fixed order when nothing has data', () => {
    const result = categoryProgress([], new Map(), ALL)
    expect(result.map((r) => r.category)).toEqual(['braco', 'ombro', 'costas', 'pernas', 'peito'])
    expect(result.every((r) => r.included === 0 && r.progress === 0 && r.top === undefined)).toBe(true)
  })

  it('uses the current category of the exercise', () => {
    const sets = bySets([['sq', twoSessions('sq', 50, 55)]])
    const before = categoryProgress([squat], sets, ALL)
    const moved = categoryProgress([{ ...squat, category: 'costas' }], sets, ALL)
    expect(before[0].category).toBe('pernas')
    expect(moved[0].category).toBe('costas')
    expect(moved.find((r) => r.category === 'pernas')?.included).toBe(0)
  })

  it('weights each exercise by its volume and exposes the top contribution', () => {
    const other: PerfExercise = { id: 'sq2', name: 'Leg press', category: 'pernas' }
    const sets = bySets([
      ['sq', twoSessions('sq', 100, 110)],
      ['sq2', twoSessions('sq2', 100, 100)],
    ])
    const [row] = categoryProgress([squat, other], sets, ALL)
    // Volumes 2100 and 2000: the +10% exercise carries 2100 of 4100, the flat one adds nothing.
    const weight = 2100 / 4100
    expect(row.progress).toBeCloseTo(weight * Math.log(1.1), 9)
    expect(row.included).toBe(2)
    expect(row.top?.exerciseId).toBe('sq')
    expect(row.top?.contribution).toBeCloseTo(weight * Math.log(1.1), 9)
  })

  it('counts one-session exercises as without comparison, not in the weight', () => {
    const extra: PerfExercise = { id: 'pr2', name: 'Crucifixo', category: 'peito' }
    const sets = bySets([
      ['pr', twoSessions('pr', 60, 66)],
      ['pr2', [{ exerciseId: 'pr2', date: '2026-12-05', reps: 10, weightKg: 500 }]],
    ])
    const row = categoryProgress([press, extra], sets, ALL).find((r) => r.category === 'peito')
    expect(row?.included).toBe(1)
    expect(row?.withoutComparison).toBe(1)
    expect(row?.progress).toBeCloseTo(Math.log(1.1), 9)
  })

  it('ranks by progress, a negative one above categories without data', () => {
    const sets = bySets([
      ['sq', twoSessions('sq', 100, 90)],
      ['pr', twoSessions('pr', 60, 66)],
    ])
    const order = categoryProgress([squat, press], sets, ALL).map((r) => r.category)
    expect(order).toEqual(['peito', 'pernas', 'braco', 'ombro', 'costas'])
  })

  it('treats exercises that have no sets in the map as not included', () => {
    expect(categoryProgress([squat], new Map(), ALL)[0].included).toBe(0)
  })

  it('recalculates after a set is edited', () => {
    const sets = twoSessions('sq', 100, 100)
    expect(categoryProgress([squat], bySets([['sq', sets]]), ALL)[0].progress).toBeCloseTo(0, 9)
    const edited = [sets[0], { ...sets[1], weightKg: 105 }]
    expect(categoryProgress([squat], bySets([['sq', edited]]), ALL)[0].progress).toBeCloseTo(
      Math.log(1.05),
      9,
    )
  })

  it('computes 20.000 sets in under 100 ms (M5.4)', () => {
    const exercises: PerfExercise[] = []
    const sets: PerfSet[] = []
    const cats: Category[] = ['braco', 'ombro', 'costas', 'pernas', 'peito']
    for (let e = 0; e < 50; e++) {
      exercises.push({ id: `e${e}`, name: `Ex ${e}`, category: cats[e % 5] })
      for (let i = 0; i < 400; i++) {
        const day = String((i % 28) + 1).padStart(2, '0')
        const month = String((Math.floor(i / 28) % 12) + 1).padStart(2, '0')
        sets.push({ exerciseId: `e${e}`, date: `2026-${month}-${day}`, reps: 8 + (i % 5), weightKg: 20 + (i % 40) })
      }
    }
    expect(sets).toHaveLength(20000)
    const grouped = groupSets(sets)
    const started = performance.now()
    const result = categoryProgress(exercises, grouped, ALL)
    expect(performance.now() - started).toBeLessThan(100)
    expect(result.every((r) => r.included > 0)).toBe(true)
  })
})

describe('formatProgress', () => {
  it.each<[number, string]>([
    [0.049, '+4,9%'],
    [0.0257, '+2,6%'],
    [-0.021, '−2,1%'],
    [0, '0,0%'],
    [0.0004, '0,0%'],
    [-0.0004, '0,0%'],
    [0.105, '+10,5%'],
    [0.0125, '+1,3%'],
    [-0.0125, '−1,3%'],
    [0.4055, '+40,6%'],
  ])('%s -> %s', (value, text) => {
    expect(formatProgress(value)).toBe(text)
  })
})

describe('groupSets', () => {
  it('groups by exercise and keeps order', () => {
    const a1 = { ...set('2026-12-01', 10, 1), exerciseId: 'a' }
    const b1 = { ...set('2026-12-01', 10, 2), exerciseId: 'b' }
    const a2 = { ...set('2026-12-02', 10, 3), exerciseId: 'a' }
    const grouped = groupSets([a1, b1, a2])
    expect(grouped.get('a')).toEqual([a1, a2])
    expect(grouped.get('b')).toEqual([b1])
  })
})
