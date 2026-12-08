import { describe, expect, it } from 'vitest'
import { parseWeight } from './format'

describe('parseWeight', () => {
  it.each([
    ['0', 0],
    ['2,5', 2.5],
    ['2.5', 2.5],
    ['999,99', 999.99],
  ])('accepts %s', (text, expected) => {
    expect(parseWeight(text)).toBe(expected)
  })

  it.each(['1000', '999,999', '-1', '', '  '])('rejects %j', (text) => {
    expect(parseWeight(text)).toBeNull()
  })
})
