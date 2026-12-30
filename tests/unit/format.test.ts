import { describe, expect, it } from 'vitest'
import { formatCents } from '@/shared/format'

describe('dollars and cents', () => {
  it.each([
    [0, '$0.00'],
    [-0, '$0.00'],
    [5, '$0.05'],
    [123_456_789, '$1,234,567.89'],
    [-22_000, '−$220.00'],
    [-1, '−$0.01'],
    [9_007_199_254_740_991, '$90,071,992,547,409.91'],
  ])('shows %i cents as %s, with no sign unless it is below zero', (cents, text) => {
    expect(formatCents(cents)).toBe(text)
  })
})
