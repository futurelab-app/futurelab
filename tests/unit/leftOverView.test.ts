import { describe, expect, it } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import type { DollarMode } from '@/engines/projection/summary'
import { leftOverView, paycheckWarningView } from '@/features/firelab/services/leftOverView'
import {
  account,
  contribution,
  entered,
  expense,
  fixed,
  from,
  income,
  member,
  monthlyExpense,
  plan,
  project,
  rates,
  starter,
} from './plans'

const view = (input: PlanDoc, mode: DollarMode = 'today') => leftOverView(input, project(input), mode)
const sentence = (input: PlanDoc, mode: DollarMode = 'today') => view(input, mode).sentence

const accounts = (cash: number) => [
  account('cash', 'cash', cash, { name: 'Checking' }),
  account('b', 'brokerage', 0, { name: 'Brokerage' }),
]

/** A year of $5,000 of pay and $3,000 of spending a month, with $20,000 of cash to keep. */
const saving = (cash: number, change: Partial<PlanDoc> = {}) =>
  plan(12, {
    accounts: accounts(cash),
    incomes: [income({ frequency: 'monthly', amountCents: 500_000 })],
    expenses: [monthlyExpense(3_000)],
    cashToKeep: entered(2_000_000),
    ...change,
  })

const INTO_BROKERAGE = { leftover: { to: 'account' as const, accountId: 'b' } }
const NOTHING = 'Nothing is left to place after savings and refilling cash. Before tax.'

describe('the sentence about leftover money', () => {
  it('says that it all stays in cash until a place is chosen', () => {
    expect(view(saving(20_000))).toMatchObject({
      state: 'ask',
      sentence: '$24,000 is left over in 2027. It stays in cash until you choose. Before tax.',
    })
  })

  it('says first what refills cash', () => {
    expect(sentence(saving(15_000))).toBe(
      '$24,000 is left over in 2027. $5,000 of it refills cash to $20,000. ' +
        'The rest, $19,000, stays in cash until you choose. Before tax.',
    )
  })

  it('names the chosen account', () => {
    expect(view(saving(15_000, INTO_BROKERAGE))).toMatchObject({
      state: 'chosen',
      sentence:
        '$24,000 is left over in 2027: $5,000 refills cash to $20,000 and $19,000 goes into Brokerage. Before tax.',
    })
    expect(sentence(saving(20_000, INTO_BROKERAGE))).toBe(
      '$24,000 is left over in 2027 and goes into Brokerage. Before tax.',
    )
  })

  it('says that it stays in cash once cash is chosen', () => {
    for (const cash of [15_000, 20_000]) {
      expect(view(saving(cash, { leftover: { to: 'cash' } }))).toMatchObject({
        state: 'chosen',
        sentence: '$24,000 is left over in 2027 and stays in cash. Before tax.',
      })
    }
  })

  it('takes a chosen account that now receives the income as cash', () => {
    expect(sentence(saving(20_000, { leftover: { to: 'account', accountId: 'cash' } }))).toBe(
      '$24,000 is left over in 2027 and stays in cash. Before tax.',
    )
  })

  // $2,000.04 of spending leaves $23,999.52 over, of which $5,000.48 refills cash and $18,999.04 is the rest.
  it('shows parts that add up to the shown left over, after rounding to dollars', () => {
    const input = saving(14_999.52, {
      ...INTO_BROKERAGE,
      expenses: [expense({ amountCents: 300_004 })],
    })

    expect(sentence(input)).toBe(
      '$24,000 is left over in 2027: $5,001 refills cash to $20,000 and $18,999 goes into Brokerage. Before tax.',
    )
  })

  // Nine months of $1,000 go to the brokerage account, and then $4,000 is spent with no pay.
  const spentLater = (change: Partial<PlanDoc> = {}) =>
    plan(12, {
      accounts: accounts(4_000),
      incomes: [income({ frequency: 'monthly', amountCents: 100_000, end: from('2027-10') })],
      expenses: [expense({ amountCents: 400_000, frequency: 'once', start: from('2027-10') })],
      cashToKeep: entered(0),
      ...change,
    })

  it('says what spending takes from savings when the rest is above the left over', () => {
    expect(sentence(spentLater(INTO_BROKERAGE))).toBe(
      '$9,000 goes into Brokerage in 2027. Over the year, spending also takes $4,000 out of your savings. Before tax.',
    )
  })

  it.each([null, { to: 'cash' as const }])('says "stays in cash" for that with the choice %o', (leftover) => {
    expect(sentence(spentLater({ leftover }))).toBe(
      '$9,000 stays in cash in 2027. Over the year, spending also takes $4,000 out of your savings. Before tax.',
    )
  })

  // As above into a 529, which never pays for spending, so $1,000 of the $5,000 is paid by nothing.
  it('does not count spending that was never paid as taken from savings', () => {
    const input = spentLater({
      accounts: [account('cash', 'cash', 4_000), account('b', 'plan529', 0, { name: 'School' })],
      leftover: { to: 'account', accountId: 'b' },
      expenses: [expense({ amountCents: 500_000, frequency: 'once', start: from('2027-10') })],
    })

    expect(sentence(input)).toBe(
      '$9,000 goes into School in 2027. Over the year, spending also takes $4,000 out of your savings. Before tax.',
    )
  })

  it('asks nothing when nothing is left to place', () => {
    const input = saving(20_000, { expenses: [monthlyExpense(5_000)] })

    expect(view(input)).toMatchObject({ state: 'nothing', sentence: NOTHING })
    expect(view({ ...input, leftover: { to: 'cash' } })).toMatchObject({ state: 'nothing', sentence: NOTHING })
  })

  it('names the months of a partial year when no full year has a rest', () => {
    const half = (end: string) =>
      plan(30, {
        startMonth: '2027-07',
        members: [member('1935-01')],
        accounts: accounts(0),
        incomes: [income({ frequency: 'monthly', amountCents: 100_000, end: from(end) })],
      })

    expect(sentence(half('2028-01'))).toBe(
      '$6,000 is left over in Jul–Dec 2027. It stays in cash until you choose. Before tax.',
    )
    // A plan of one month names that month.
    const one = plan(1, { incomes: [income({ frequency: 'monthly', amountCents: 100_000 })] })
    expect(sentence(one)).toContain('$1,000 is left over in Jan 2027.')
  })

  // $20,000 after eleven months of 3% inflation is $20,549.09.
  it("gives the amount to keep in future dollars as of the year's last month", () => {
    const input = saving(15_000, { assumptions: rates({ inflation: 0.03 }) })

    expect(sentence(input, 'future')).toContain('refills cash to $20,549.')
    expect(sentence(input, 'today')).toContain('refills cash to $20,000.')
  })
})

describe('the places leftover money can go', () => {
  const offered = plan(12, {
    accounts: [
      account('cash', 'cash', 0),
      account('second', 'savings', 0),
      account('work', '401k', 0),
      account('b', 'brokerage', 0),
      account('ira', 'rothIra', 0),
      account('sep', 'sepIra', 0),
      account('hsa', 'hsa', 0),
      account('school', 'plan529', 0),
      account('pay', 'deferredComp', 0),
    ],
  })
  const limits = 'FutureLab does not check yearly limits.'

  it('are the accounts that can be saved into from what is left, without the one that receives income', () => {
    expect(view(offered).accounts.map(({ id }) => id)).toEqual(['second', 'b', 'ira', 'sep', 'hsa', 'school'])
  })

  it('say what is not checked or never done', () => {
    expect(Object.fromEntries(view(offered).accounts.map(({ id, notes }) => [id, notes]))).toEqual({
      second: [],
      b: [],
      ira: [limits],
      sep: [limits],
      hsa: [limits],
      school: [limits, 'It is never used to pay living costs.'],
    })
  })
})

// The answers of a starter plan, born January 1992: cash earns its default of 0%.
const saver = starter({
  birthMonth: '1992-01',
  retirementAge: 60,
  cashCents: 2_000_000,
  investmentCents: 10_000_000,
  yearlyIncomeCents: 6_000_000,
  yearlySpendingCents: 3_600_000,
})
const ZERO = 'Cash earns 0% unless you change it.'

describe('the left-over note', () => {
  it("says what was left over in today's dollars", () => {
    expect(view(saver)).toMatchObject({
      state: 'ask',
      sentence: '$24,000 is left over in 2027. It stays in cash until you choose. Before tax.',
      cashNote: ZERO,
    })
  })

  it('says what was left over in future dollars', () => {
    expect(sentence(saver, 'future')).toContain('$24,274 is left over in 2027.')
  })

  it('passes over a first year that is not full', () => {
    expect(sentence({ ...saver, startMonth: '2027-03' }, 'future')).toContain(' in 2028. ')
  })

  it('passes over a year in which all income was spent', () => {
    const paid = (cents: number) =>
      plan(36, {
        incomes: [income({ frequency: 'monthly', amountCents: cents })],
        expenses: [monthlyExpense(1_000), expense({ id: 'first-year', end: from('2028-01') })],
      })

    expect(sentence(paid(100_000))).toBe(NOTHING)
    expect(sentence(paid(200_000))).toContain('$12,000 is left over in 2028.')
  })

  it.each([
    ['there is no income', starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })],
    ['all of it only refills cash', saving(0, { cashToKeep: entered(10_000_000) })],
  ])('says that nothing is left over when %s', (_, input) => {
    expect(sentence(input)).toBe(NOTHING)
    expect(sentence(input, 'future')).toBe(NOTHING)
  })

  const earning = { incomes: [income({ frequency: 'monthly', amountCents: 100_000 })] }
  // As a starter plan has it, where the test plans above count every rate as entered.
  const cashAtDefault = { ...plan(1).assumptions, cashReturn: { value: 0, source: 'default' as const } }

  it('does not say that cash earns 0% once a cash return is entered', () => {
    const input = plan(12, { ...earning, assumptions: { ...plan(1).assumptions, cashReturn: entered(0) } })

    expect(view(input).cashNote).toBeNull()
    expect(view(plan(12, { ...earning, assumptions: cashAtDefault })).cashNote).toBe(ZERO)
  })

  it('does not say that cash earns 0% when the receiving account has its own return', () => {
    const input = plan(12, {
      ...earning,
      accounts: [account('cash', 'cash', 0, { annualReturn: 0.02 })],
      assumptions: cashAtDefault,
    })

    expect(view(input).cashNote).toBeNull()
  })
})

describe('the warning about paycheck savings', () => {
  const paid = (spent: number, change: Partial<PlanDoc> = {}) =>
    saving(20_000, {
      contributions: [contribution('b', { amount: fixed(500) })],
      expenses: [monthlyExpense(spent)],
      ...change,
    })
  const warning = (input: PlanDoc, mode: DollarMode = 'today') => paycheckWarningView(project(input), mode)

  it('names the first month pay does not cover spending, and what savings cover in that year', () => {
    expect(warning(paid(4_700))).toBe(
      'After your paycheck savings, pay does not cover spending from January 2027. ' +
        'Savings you already have cover the rest: $2,400 in 2027. Before tax.',
    )
  })

  it('is not given when nothing is saved from the paycheck', () => {
    expect(warning(paid(4_700, { contributions: [] }))).toBeNull()
  })

  it('is not given for a yearly bill that the rest of the year makes up for', () => {
    const bill = expense({ id: 'bill', amountCents: 240_000, frequency: 'yearly', payMonth: 12 })

    expect(warning(paid(4_300, { expenses: [monthlyExpense(4_300), bill] }))).toBeNull()
  })
})
