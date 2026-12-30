import { describe, expect, it } from 'vitest'
import { coversInterest, payoff } from '@/domain/loans'
import { interestCents, shareCents } from '@/domain/money'
import { toMonthIndex } from '@/domain/months'
import { loan, START } from './plans'

const start = toMonthIndex(START)

describe("a month's interest", () => {
  // The balance times the yearly rate divided by 12, rounded half up.
  it.each([
    [1_000_000, 0.12, 10_000],
    [1_000_000, 0.24, 20_000],
    [2_000_000, 0.06, 10_000],
    [10_050, 0.12, 101],
    [10_049, 0.12, 100],
    [1_000_000, 0, 0],
    [0, 0.12, 0],
    [100_000_000_000_000, 0.5, 4_166_666_666_667],
  ])('on %i cents at %f a year is %i cents', (balance, rate, interest) => {
    expect(interestCents(balance, rate)).toBe(interest)
  })
})

describe('a share of an amount', () => {
  // 125.00125 rounds down and 125.005 is an exact half cent.
  it.each([
    [500_005, 0.025, 12_500],
    [500_020, 0.025, 12_501],
    [500_000, 0, 0],
    [500_000, 1, 500_000],
    [99_999_999_999_999, 0.5, 50_000_000_000_000],
  ])('of %i cents at %f is %i cents', (cents, share, part) => {
    expect(shareCents(cents, share)).toBe(part)
  })
})

describe('whether a payment covers the interest', () => {
  // The first month's interest on $10,000 at 12% is $100.00.
  it.each([
    [10_001, true],
    [10_000, false],
    [9_999, false],
  ])('a payment of %i cents: %s', (paymentCents, covers) => {
    expect(coversInterest(loan({ paymentCents }))).toBe(covers)
  })

  it('takes any payment at 0%, and no payment of nothing', () => {
    expect(coversInterest(loan({ annualRate: 0, paymentCents: 1 }))).toBe(true)
    expect(coversInterest(loan({ annualRate: 0, paymentCents: 0 }))).toBe(false)
  })
})

describe('the payoff month', () => {
  it('is the sixth month for $10,000 at 12% paying $2,000', () => {
    expect(payoff(loan(), start)).toEqual({ month: start + 5, interestCents: 31_117 })
  })

  // 59 payments of $386.66 and one of $386.41.
  it('is December 2031 for $20,000 at 6% paying $386.66', () => {
    const terms = loan({ balanceCents: 2_000_000, annualRate: 0.06, paymentCents: 38_666 })

    expect(payoff(terms, start)).toEqual({ month: toMonthIndex('2031-12'), interestCents: 319_935 })
  })

  it('is never when the payment does not cover the interest', () => {
    expect(payoff(loan({ paymentCents: 10_000 }), start)).toBeNull()
    expect(payoff(loan({ balanceCents: 100_000_000_000_000, annualRate: 0.5, paymentCents: 1 }), start)).toBeNull()
    expect(payoff(loan({ annualRate: 0, paymentCents: 0 }), start)).toBeNull()
  })

  it('is given up to 1,440 months and no further', () => {
    const slow = (balanceCents: number) => loan({ balanceCents, annualRate: 0, paymentCents: 1 })

    expect(payoff(slow(1_440), start)).toEqual({ month: start + 1_439, interestCents: 0 })
    expect(payoff(slow(1_441), start)).toBeNull()
  })

  it('is the start month when nothing is owed', () => {
    expect(payoff(loan({ balanceCents: 0 }), start)).toEqual({ month: start, interestCents: 0 })
  })
})
