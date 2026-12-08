// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CATEGORIES, type Category } from '@/domain/categories'
import {
  personalRecords,
  recordsBrokenOn,
  recordsByCategory,
  type ExerciseInfo,
  type SetFact,
} from '@/domain/records'

const DAY_THREE = '2026-12-03'
let counter = 0

function fact(
  exerciseId = 'e1',
  { weight = 40, reps = 10, day = DAY_THREE, at = '2026-12-01T08:00:00.000Z', id }: {
    weight?: number
    reps?: number
    day?: string
    at?: string
    id?: string
  } = {},
): SetFact {
  counter += 1
  return {
    id: id ?? `s${String(counter).padStart(4, '0')}`,
    exerciseId,
    date: day,
    createdAt: at,
    reps,
    weightKg: weight,
  }
}

function info(id: string, name: string, category: Category): ExerciseInfo {
  return { id, name, nameNorm: name.toLowerCase(), category }
}

describe('personalRecords', () => {
  it('picks the highest weight', () => {
    const best = personalRecords([fact('e1', { weight: 40 }), fact('e1', { weight: 50.25 }), fact('e1', { weight: 45 })])
    expect(best.get('e1')?.weightKg).toBe(50.25)
  })

  it('breaks a weight tie by more reps', () => {
    const best = personalRecords([
      fact('e1', { reps: 8 }),
      fact('e1', { reps: 10, day: '2026-12-05' }),
      fact('e1', { reps: 9 }),
    ])
    expect(best.get('e1')?.reps).toBe(10)
  })

  it('breaks a full tie by the oldest workout date, whatever the order', () => {
    const older = fact('e1', { day: '2026-12-01', at: '2026-12-09T00:00:00.000Z' })
    const newer = fact('e1', { day: '2026-12-05', at: '2026-12-01T00:00:00.000Z' })
    expect(personalRecords([newer, older]).get('e1')).toBe(older)
    expect(personalRecords([older, newer]).get('e1')).toBe(older)
  })

  it('then by createdAt, then by id', () => {
    const first = fact('e1', { at: '2026-12-01T08:00:00.001Z' })
    const second = fact('e1', { at: '2026-12-01T08:00:00.002Z' })
    expect(personalRecords([second, first]).get('e1')).toBe(first)
    const a = fact('e1', { id: 'a' })
    const b = fact('e1', { id: 'b' })
    expect(personalRecords([b, a]).get('e1')).toBe(a)
  })

  it('compares weights exactly (no float drift)', () => {
    const exact = fact('e1', { weight: 0.3, reps: 5 })
    const drift = fact('e1', { weight: 0.1 + 0.2, reps: 4 })
    expect(personalRecords([drift, exact]).get('e1')).toBe(exact)
  })

  it('is per exercise', () => {
    const best = personalRecords([fact('e1', { weight: 50 }), fact('e2', { weight: 10 })])
    expect([...best.keys()].sort()).toEqual(['e1', 'e2'])
  })
})

describe('recordsByCategory', () => {
  it('always has the five categories in order', () => {
    const result = recordsByCategory([], new Map())
    expect(result.map((g) => g.category)).toEqual([...CATEGORIES])
    expect(result.every((g) => g.items.length === 0)).toBe(true)
  })

  it('orders by weight desc, reps desc, then name', () => {
    const facts = [
      fact('a', { weight: 40, reps: 10 }),
      fact('b', { weight: 50, reps: 5 }),
      fact('c', { weight: 40, reps: 12 }),
      fact('d', { weight: 40, reps: 10 }),
    ]
    const exercises = new Map([
      ['a', info('a', 'Remada', 'costas')],
      ['b', info('b', 'Barra fixa', 'costas')],
      ['c', info('c', 'Pulldown', 'costas')],
      ['d', info('d', 'Puxada alta', 'costas')],
      ['z', info('z', 'Sem séries', 'costas')],
    ])
    const groups = new Map(recordsByCategory(facts, exercises).map((g) => [g.category, g]))
    expect(groups.get('costas')?.items.map((i) => i.name)).toEqual([
      'Barra fixa',
      'Pulldown',
      'Puxada alta',
      'Remada',
    ])
    expect(groups.get('costas')?.items[0]).toEqual({
      exerciseId: 'b',
      name: 'Barra fixa',
      weightKg: 50,
      reps: 5,
      date: DAY_THREE,
    })
  })

  it('uses the current category and ignores unknown exercises', () => {
    const facts = [fact('a'), fact('ghost')]
    const result = recordsByCategory(facts, new Map([['a', info('a', 'Remada', 'ombro')]]))
    const groups = new Map(result.map((g) => [g.category, g.items.map((i) => i.exerciseId)]))
    expect(groups.get('ombro')).toEqual(['a'])
    expect(groups.get('costas')).toEqual([])
  })
})

describe('recordsBrokenOn', () => {
  it('the first record of an exercise counts', () => {
    const broken = recordsBrokenOn([fact('e1', { day: DAY_THREE, weight: 40 })], DAY_THREE)
    expect(broken.get('e1')?.weightKg).toBe(40)
  })

  it('must be strictly greater than any earlier day', () => {
    const before = fact('e1', { day: '2026-12-01', weight: 50 })
    expect(recordsBrokenOn([before, fact('e1', { weight: 50, reps: 20 })], DAY_THREE).size).toBe(0)
    expect(recordsBrokenOn([before, fact('e1', { weight: 45 })], DAY_THREE).size).toBe(0)
    const higher = recordsBrokenOn([before, fact('e1', { weight: 50.25 })], DAY_THREE)
    expect(higher.get('e1')?.weightKg).toBe(50.25)
  })

  it('returns the best set of the day: weight, then reps', () => {
    const history = [
      fact('e1', { day: '2026-12-01', weight: 30 }),
      fact('e1', { weight: 40, reps: 12 }),
      fact('e1', { weight: 45, reps: 6 }),
      fact('e1', { weight: 45, reps: 8 }),
    ]
    const best = recordsBrokenOn(history, DAY_THREE).get('e1')
    expect([best?.weightKg, best?.reps]).toEqual([45, 8])
  })

  it('ignores later days and is per exercise', () => {
    const history = [
      fact('e1', { day: '2026-12-01', weight: 60 }),
      fact('e1', { weight: 50 }),
      fact('e2', { weight: 20 }),
      fact('e2', { day: '2026-12-05', weight: 99 }),
    ]
    expect([...recordsBrokenOn(history, DAY_THREE).keys()]).toEqual(['e2'])
  })

  it('is empty when nothing was done that day', () => {
    expect(recordsBrokenOn([fact('e1', { day: '2026-12-01' })], DAY_THREE).size).toBe(0)
  })
})
