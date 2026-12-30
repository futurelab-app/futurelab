import { describe, expect, it } from 'vitest'
import { lowerExpense } from '@/domain/debtAndProperty'
import type { Expense, Loan, PlanDoc } from '@/domain/plan'
import {
  expensesToOffer,
  interestProblem,
  loanRow,
  lowering,
  payoffLine,
  pickExpense,
} from '@/features/firelab/services/loanView'
import { expense, loan, starter } from './plans'

// Born January 1987 and planned to age 95, from January 2027.
const plan = (change: Partial<PlanDoc> = {}): PlanDoc => ({
  ...starter({ birthMonth: '1987-01', cashCents: 100_000 }),
  ...change,
})

const car = (change: Partial<Loan> = {}) =>
  loan({ kind: 'auto', name: 'Car loan', balanceCents: 2_000_000, annualRate: 0.06, paymentCents: 38_666, ...change })

const living = (dollars: number, change: Partial<Expense> = {}) =>
  expense({
    id: 'living',
    name: 'Living expenses',
    amountCents: dollars * 100,
    frequency: 'monthly',
    start: { at: 'planStart' },
    end: { at: 'planEnd' },
    ...change,
  })

describe('when a loan is paid off', () => {
  it('gives the month and the interest from now', () => {
    expect(payoffLine(plan(), car())).toBe(
      'Paid off in December 2031 if every payment is made. About $3,199 of interest from now.',
    )
  })

  it('says that a loan which outlives the plan is still owed at its end', () => {
    // 0% on $2,000,000 at $1,000 a month takes 2,000 months; the plan ends after 660.
    const long = car({ balanceCents: 200_000_000, annualRate: 0, paymentCents: 100_000 })
    expect(payoffLine(plan(), long)).toBe('Still owed at the end of the plan.')
    expect(loanRow(plan(), long).payoff).toBe('Still owed at the end of the plan')

    // Paid off after 800 months, which is within 120 years and past the end of the plan.
    const past = car({ balanceCents: 80_000_000, annualRate: 0, paymentCents: 100_000 })
    expect(payoffLine(plan(), past)).toBe('Still owed at the end of the plan.')
  })

  it('takes the last month of the plan as paid off, and the one after it as still owed', () => {
    const paidIn = (months: number) => car({ balanceCents: months * 100, annualRate: 0, paymentCents: 100 })
    expect(loanRow(plan(), paidIn(660)).payoff).toBe('Paid off in December 2081 if every payment is made')
    expect(loanRow(plan(), paidIn(661)).payoff).toBe('Still owed at the end of the plan')
  })

  it('reads a balance of nothing as paid off', () => {
    expect(payoffLine(plan(), car({ balanceCents: 0 }))).toBe('Paid off.')
    expect(loanRow(plan(), car({ balanceCents: 0 })).payoff).toBe('Paid off')
  })

  it('says that a payment which does not cover the interest leaves the loan owed', () => {
    expect(payoffLine(plan(), car({ paymentCents: 100 }))).toBe('Still owed at the end of the plan.')
  })
})

describe('a loan in the list', () => {
  it('shows what is owed, its type, its payment and rate, and when it ends', () => {
    expect(loanRow(plan(), car({ annualRate: 0.065 }))).toEqual({
      owed: '$20,000 owed',
      type: 'Car loan',
      payment: '$387 a month at 6.5%',
      payoff: 'Paid off in January 2032 if every payment is made',
    })
  })
})

describe('a payment that is too small', () => {
  const terms = (paymentCents: number) => car({ balanceCents: 1_000_000, annualRate: 0.12, paymentCents })

  it('is refused at the interest of the first month, which is named', () => {
    expect(interestProblem(terms(10_000))).toBe(
      'This payment does not cover the interest of about $100 a month, so the debt would never be paid off. Enter a higher payment.',
    )
  })

  it('is accepted a cent above it', () => {
    expect(interestProblem(terms(10_001))).toBeNull()
  })
})

describe('lowering an expense by a loan payment', () => {
  it.each([
    ['monthly', 200_000, 160_000],
    ['weekly', 50_000, 40_769],
    ['biweekly', 100_000, 81_538],
    ['yearly', 2_400_000, 1_920_000],
  ] as const)('keeps the amount %s: %i cents becomes %i', (frequency, amountCents, lowered) => {
    expect(lowerExpense({ amountCents, frequency }, 40_000)).toBe(lowered)
  })

  it('can lower an expense worth exactly the payment to nothing, and not one worth a cent less', () => {
    expect(lowerExpense({ amountCents: 40_000, frequency: 'monthly' }, 40_000)).toBe(0)
    expect(lowerExpense({ amountCents: 39_999, frequency: 'monthly' }, 40_000)).toBeNull()
  })

  it('gives nothing for a one-time expense, which has no yearly amount', () => {
    expect(lowerExpense({ amountCents: 1_000_000, frequency: 'once' }, 40_000)).toBeNull()
  })

  it.each([
    ['monthly', 2_000, '$2,000 to $1,600 per month', '$1,600'],
    ['weekly', 500, '$500 to $407.69 every week', '$407.69'],
    ['biweekly', 1_000, '$1,000 to $815.38 every two weeks', '$815.38'],
    ['yearly', 24_000, '$24,000 to $19,200 per year', '$19,200'],
  ] as const)('says the old and new %s amount', (frequency, dollars, change, amount) => {
    expect(lowering(living(dollars, { frequency }), 40_000)).toEqual({
      text: `Living expenses would go from ${change}.`,
      lowerLabel: `Lower it to ${amount}`,
    })
  })

  it('says why an expense that is too small cannot be lowered, and offers nothing', () => {
    expect(lowering(living(300), 40_000)).toEqual({
      text: 'Living expenses is $300 per month, less than this payment. Choose another expense, or save and lower your spending yourself.',
      lowerLabel: null,
    })
  })
})

describe('the expenses offered', () => {
  const named = (id: string, change: Partial<Expense>) => living(100, { id, name: id, ...change })

  it('are the repeating ones that run in the first month of the plan', () => {
    const memberId = plan().members[0]!.id
    const expenses = [
      named('running', {}),
      named('since before', { start: { at: 'month', month: '2020-05' } }),
      named('until next month', { end: { at: 'month', month: '2027-02' } }),
      named('one time', { frequency: 'once', start: { at: 'month', month: '2027-01' } }),
      named('later', { start: { at: 'month', month: '2027-02' } }),
      named('ended', { start: { at: 'month', month: '2020-05' }, end: { at: 'month', month: '2027-01' } }),
      named('after retiring', { start: { at: 'retirement', memberId } }),
    ]

    const offered = expensesToOffer(plan({ expenses })).map(({ id }) => id)

    expect(offered).toEqual(['running', 'since before', 'until next month'])
  })

  it('has the only one chosen, and none while there are several and none was picked', () => {
    const [rent, food] = [named('rent', {}), named('food', {})]
    expect(pickExpense([rent], '')).toBe(rent)
    expect(pickExpense([rent, food], '')).toBeNull()
    expect(pickExpense([rent, food], 'food')).toBe(food)
    expect(pickExpense([rent, food], 'gone')).toBeNull()
    expect(pickExpense([], '')).toBeNull()
  })
})
