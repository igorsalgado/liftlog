// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { exerciseId, newSetId, NS_EXERCISE, NS_WORKOUT, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { readFixtureJson } from '@/testing/sharedFixtures'

interface IdsFixture {
  namespaces: { exercise: string; workout: string }
  cases: { kind: string; user_id: string; input: string; normalized?: string; id: string }[]
}

const fixture = readFixtureJson<IdsFixture>('ids.json')
const exerciseCases = fixture.cases.filter((c) => c.kind === 'exercise')
const workoutCases = fixture.cases.filter((c) => c.kind === 'workout')

describe('ids (shared/fixtures/ids.json)', () => {
  it('uses the namespaces of the fixture', () => {
    expect(NS_EXERCISE).toBe(fixture.namespaces.exercise)
    expect(NS_WORKOUT).toBe(fixture.namespaces.workout)
  })

  it('covers both kinds', () => {
    expect(exerciseCases.length).toBeGreaterThan(0)
    expect(workoutCases.length).toBeGreaterThan(0)
    expect(exerciseCases.length + workoutCases.length).toBe(fixture.cases.length)
  })

  it.each(exerciseCases.map((c) => [c.input, c] as const))('exercise %j', (_, c) => {
    expect(normalize(c.input)).toBe(c.normalized)
    expect(exerciseId(c.user_id, c.input)).toBe(c.id)
  })

  it.each(workoutCases.map((c) => [c.input, c] as const))('workout %s', (_, c) => {
    expect(workoutId(c.user_id, c.input)).toBe(c.id)
  })
})

describe('normalize', () => {
  it.each([
    ['Ação\tRápida\n', 'acao rapida'],
    ['ÁÉÍ', 'aei'],
    ['', ''],
    ['  ', ''],
  ])('%j → %j', (raw, expected) => {
    expect(normalize(raw)).toBe(expected)
  })
})

describe('newSetId', () => {
  it('is a fresh UUIDv4', () => {
    const id = newSetId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newSetId()).not.toBe(id)
  })
})
