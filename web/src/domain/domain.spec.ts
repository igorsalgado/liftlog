// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CATEGORIES,
  CATEGORY_LABELS,
  categoryTitle,
  isCategory,
  type Category,
} from '@/domain/categories'
import { addDays, dayMonth, dayMonthYear, weekday } from '@/domain/dates'
import { formatWeight, toCents } from '@/domain/weight'
import { EMPTY_TITLE, workoutTitle } from '@/domain/workoutTitle'

describe('categories', () => {
  it('has the nine slugs in the fixed order', () => {
    expect(CATEGORIES).toEqual([
      'biceps', 'triceps', 'ombro', 'costas', 'quadriceps', 'posterior', 'gluteos', 'panturrilhas', 'peito',
    ])
  })

  it('labels keep the accent', () => {
    expect(CATEGORIES.map((c) => CATEGORY_LABELS[c])).toEqual([
      'bíceps',
      'tríceps',
      'ombro',
      'costas',
      'quadríceps',
      'posterior de coxa',
      'glúteos',
      'panturrilhas',
      'peito',
    ])
    expect(categoryTitle('biceps')).toBe('Bíceps')
  })

  it('validates slugs', () => {
    expect(isCategory('peito')).toBe(true)
    expect(isCategory('braco')).toBe(false)
    expect(isCategory('pernas')).toBe(false)
    expect(isCategory('core')).toBe(false)
    expect(isCategory('bíceps')).toBe(false)
    expect(isCategory('')).toBe(false)
  })
})

describe('workoutTitle', () => {
  it.each<[Category[], string]>([
    [[], EMPTY_TITLE],
    [['peito'], 'Treino de peito'],
    [['biceps'], 'Treino de bíceps'],
    [['peito', 'ombro'], 'Treino de peito e ombro'],
    [['peito', 'ombro', 'biceps'], 'Treino de peito, ombro e bíceps'],
    [['peito', 'peito', 'ombro', 'peito', 'biceps', 'ombro'], 'Treino de peito, ombro e bíceps'],
    [['costas', 'biceps', 'quadriceps', 'ombro', 'peito'], 'Treino de costas, bíceps, quadríceps, ombro e peito'],
  ])('%j → %s', (categories, expected) => {
    expect(workoutTitle(categories)).toBe(expected)
  })

  it('accepts any iterable', () => {
    function* gen(): Generator<Category> {
      yield 'ombro'
      yield 'costas'
    }
    expect(workoutTitle(gen())).toBe('Treino de ombro e costas')
  })

  it('"Treino de hoje" is the empty title', () => {
    expect(EMPTY_TITLE).toBe('Treino de hoje')
  })
})

describe('formatWeight', () => {
  it.each([
    [30, '30'],
    [30.0, '30'],
    [2.5, '2,5'],
    [12.25, '12,25'],
    [12.5, '12,5'],
    [0.5, '0,5'],
    [0.05, '0,05'],
    [0, '0'],
    [100, '100'],
    [35.25, '35,25'],
    [999.99, '999,99'],
    [0.1 + 0.2, '0,3'],
  ])('%d → %s', (weight, text) => {
    expect(formatWeight(weight)).toBe(text)
  })

  it('compares in exact hundredths', () => {
    expect(toCents(50.25)).toBe(5025)
    expect(toCents(0.1 + 0.2)).toBe(toCents(0.3))
  })
})

describe('dates', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-07', -6)).toBe('2026-12-01')
    expect(addDays('2026-12-02', -6)).toBe('2026-11-26')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('gives the pt-BR weekday', () => {
    expect(weekday('2026-12-07')).toBe('seg')
    expect(weekday('2026-12-05')).toBe('sáb')
    expect(weekday('2026-12-06')).toBe('dom')
  })

  it('formats day and month', () => {
    expect(dayMonth('2026-12-03')).toBe('03/12')
    expect(dayMonthYear('2026-12-03')).toBe('03/12/2026')
  })

  it('rejects invalid dates', () => {
    expect(() => addDays('2026-02-30', 0)).toThrow(RangeError)
    expect(() => weekday('07/12/2026')).toThrow(RangeError)
  })
})
