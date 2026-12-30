import { describe, expect, it } from 'vitest'
import type { AccountTypeId } from '@/domain/accountTypes'
import { toMonthIndex } from '@/domain/months'
import type { Contribution, Expense, Income, PlanDoc } from '@/domain/plan'
import type { Projection } from '@/engines/projection/simulate'
import { leftOverYear, paycheckWarning, rollUpYears } from '@/engines/projection/summary'
import {
  START,
  account,
  contribution,
  expense,
  fixed,
  from,
  income,
  loan,
  member,
  monthlyExpense,
  percent,
  plan,
  project,
  rates,
  yearlySalary,
} from './plans'

const salary = (dollars = 5_000, change: Partial<Income> = {}) =>
  income({ amountCents: Math.round(dollars * 100), frequency: 'monthly', ...change })

/** A plan with an empty cash account first, one account for each id, and a monthly salary of $5,000. */
function saving(
  contributions: Contribution[],
  change: Partial<PlanDoc> & { months?: number; types?: Record<string, AccountTypeId> } = {},
) {
  const { months = 1, types, ...rest } = change
  const others = Object.entries<AccountTypeId>(types ?? { a: '401k' }).map(([id, type]) => account(id, type, 0))
  return project(
    plan(months, {
      accounts: [account('cash', 'cash', 0), ...others],
      incomes: [salary()],
      contributions,
      ...rest,
    }),
  )
}

const posted = (projection: Projection, kind: 'contribution' | 'match', id: string) =>
  projection.months.map((m) =>
    projection.entries
      .filter((e) => e.month === m.month && e.kind === kind && e.sourceId === id)
      .reduce((sum, e) => sum + e.cents, 0),
  )

/** Leftover savings, with no salary to stop with. */
const fromRest = (accountId: string, amount: Contribution['amount'], change: Partial<Contribution> = {}) =>
  contribution(accountId, { from: 'leftover', incomeId: null, amount, ...change })

/**
 * Cash, the accounts `ira`, `b` and `d`, and what each month did. Money left over goes to `d`, and cash starts at the
 * amount to keep.
 */
function leftOver(change: Partial<PlanDoc> & { months?: number; cash?: number; keep?: number; pay?: number } = {}) {
  const { months = 1, cash = 5_000, keep = cash, pay = 700, ...rest } = change
  return project(
    plan(months, {
      accounts: [
        account('cash', 'cash', cash),
        account('ira', 'traditionalIra', 0),
        account('b', 'brokerage', 0),
        account('d', 'brokerage', 0),
      ],
      incomes: [salary(pay)],
      cashToKeep: { value: keep * 100, source: 'entered' },
      leftover: { to: 'account', accountId: 'd' },
      ...rest,
    }),
  )
}

const refills = (projection: Projection) => projection.months.map((m) => m.refillCents)
const rests = (projection: Projection) => projection.months.map((m) => m.restCents)
const cashAtEnd = (projection: Projection) => projection.months.map((m) => m.closingCents[0])

const half = (upToShare: number | null = 0.06) => ({ rate: 0.5, upToShare })

describe('saving from the paycheck', () => {
  // Saved 500.00; the match is half of 300.00; 5,000 - 3,800 - 500 is left over.
  it('saves 10% of a $5,000 salary and adds a match of half, up to 6%', () => {
    const projection = saving([contribution('a', { match: half() })], { expenses: [monthlyExpense(3_800)] })
    const [month] = projection.months

    expect([month!.savedCents, month!.paycheckSavedCents, month!.matchCents]).toEqual([50_000, 50_000, 15_000])
    expect(month!.incomeCents).toBe(500_000)
    expect(month!.netWorthCents).toBe(135_000)
    expect(month!.closingCents).toEqual([70_000, 65_000])
    expect(rollUpYears(projection, 'future')[0]!.leftOverCents).toBe(70_000)
    expect(projection.entries.filter((e) => e.kind === 'contribution' || e.kind === 'match')).toEqual([
      { month: toMonthIndex(START), from: 0, to: 1, cents: 50_000, kind: 'contribution', sourceId: 'save-a' },
      { month: toMonthIndex(START), from: 'employer', to: 1, cents: 15_000, kind: 'match', sourceId: 'save-a' },
    ])
  })

  it('matches half of everything saved when there is no limit', () => {
    const [month] = saving([contribution('a', { match: half(null) })]).months

    expect(month!.matchCents).toBe(25_000)
  })

  // 2.5% of 500,005 cents is 12,500.125, and of 500,020 cents it is 12,500.5.
  it('rounds a percentage of pay to the nearest cent, and a half cent up', () => {
    const saved = (pay: number) =>
      saving([contribution('a', { amount: percent(0.025) })], { incomes: [salary(pay)] }).months[0]!.savedCents

    expect([saved(5_000.05), saved(5_000.2)]).toEqual([12_500, 12_501])
  })

  it('saves nothing at 0% and the whole pay at 100%', () => {
    const nothing = saving([contribution('a', { amount: percent(0), match: half() })])
    const all = saving([contribution('a', { amount: percent(1) })])

    expect([nothing.months[0]!.savedCents, nothing.months[0]!.matchCents]).toEqual([0, 0])
    expect(nothing.entries.map((e) => e.kind)).toEqual(['income'])
    expect([all.months[0]!.savedCents, all.months[0]!.closingCents]).toEqual([500_000, [0, 500_000]])
  })

  it('never saves more from one salary than it pays, the first saving first', () => {
    const [month] = saving([contribution('a', { amount: percent(0.8) }), contribution('b', { amount: percent(0.3) })], {
      types: { a: '401k', b: 'roth401k' },
    }).months

    expect(month!.closingCents).toEqual([0, 400_000, 100_000])
    expect(month!.savedCents).toBe(500_000)
  })

  it('cuts a set saving to the pay', () => {
    const saved = (dollars: number) => saving([contribution('a', { amount: fixed(dollars) })]).months[0]!.savedCents

    expect([saved(6_000), saved(5_000)]).toEqual([500_000, 500_000])
  })

  // 500.00 x 1.03^(1/12) is 501.23, and 500.00 x 1.03 is 515.00.
  it('raises a set saving that follows inflation month by month, to 515.00 in month 13', () => {
    const contributions = [contribution('a', { amount: fixed(500, 'monthly', { kind: 'inflation' }) })]
    const saved = saving(contributions, { months: 13, assumptions: rates({ inflation: 0.03 }) }).months.map(
      (m) => m.savedCents,
    )

    expect([saved[0], saved[1], saved[12]]).toEqual([50_000, 50_123, 51_500])
  })

  it('spreads a weekly saving over the months like a weekly amount', () => {
    const projection = saving([contribution('a', { amount: fixed(100, 'weekly') })], { months: 3 })

    expect(posted(projection, 'contribution', 'save-a')).toEqual([43_333, 43_334, 43_333])
  })

  // Born June 1967 and retiring at 60: the salary pays in January to May 2027.
  it('stops with the salary, and the match with it', () => {
    const projection = saving([contribution('a', { match: half() })], {
      members: [member('1967-06', 60)],
      incomes: [yearlySalary(60_000)],
      months: 7,
    })

    expect(posted(projection, 'contribution', 'save-a').slice(3, 7)).toEqual([50_000, 50_000, 0, 0])
    expect(posted(projection, 'match', 'save-a').slice(3, 7)).toEqual([15_000, 15_000, 0, 0])
  })

  it('saves a share of a bonus only in the month it is paid', () => {
    const bonus = income({ id: 'bonus', amountCents: 1_000_000, frequency: 'yearly', payMonth: 3 })
    const projection = saving([contribution('a'), contribution('b', { incomeId: 'bonus' })], {
      types: { a: '401k', b: 'brokerage' },
      incomes: [salary(), bonus],
      months: 12,
    })

    expect(posted(projection, 'contribution', 'save-b')).toEqual([0, 0, 100_000, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(posted(projection, 'contribution', 'save-a')).toEqual(Array<number>(12).fill(50_000))
  })

  it.each([
    ['yearly', 5_000, 500_000],
    ['monthly', 100, 120_000],
  ] as const)('saves a year of a set %s amount from pay that arrives in one month', (frequency, dollars, cents) => {
    const change = { types: { a: '401k' }, months: 24 } as const
    const contributions = [contribution('a', { amount: fixed(dollars, frequency), match: half() })]
    const pay = { amountCents: 2_000_000 }
    const inMarch = saving(contributions, { ...change, incomes: [income({ ...pay, payMonth: 3 })] })
    const once = saving(contributions, { ...change, incomes: [income({ ...pay, frequency: 'once' })] })
    const saved = (projection: Projection) => projection.months.map((month) => month.savedCents)
    const only = (...paid: number[]) => Array.from({ length: 24 }, (_, index) => (paid.includes(index) ? cents : 0))

    expect(saved(inMarch)).toEqual(only(2, 14))
    expect(saved(once)).toEqual(only(0))
  })

  // $100,000 a year is well past any yearly limit, and all of it is saved.
  it('applies no yearly limit', () => {
    const projection = saving([contribution('a', { amount: fixed(100_000, 'yearly') })], {
      incomes: [salary(20_000)],
      months: 12,
    })

    expect(posted(projection, 'contribution', 'save-a').reduce((sum, cents) => sum + cents)).toBe(10_000_000)
  })

  it('posts nothing for a saving whose income was deleted', () => {
    const projection = saving([contribution('a', { incomeId: 'gone', match: half() })])

    expect([projection.months[0]!.savedCents, projection.months[0]!.matchCents]).toEqual([0, 0])
  })

  // A stored plan can hold this, although the form does not offer it.
  it('posts nothing into the account that receives income', () => {
    const projection = saving([contribution('cash')])

    expect(projection.entries.map((e) => e.kind)).toEqual(['income'])
  })

  // $1,000 of cash. 500 is saved, then 5,000 - 500 - 4,700 leaves 200 to come from cash.
  it('saves into a brokerage account before spending, and draws what spending then lacks', () => {
    const projection = saving([contribution('a', { amount: fixed(500) })], {
      accounts: [account('cash', 'cash', 1_000), account('a', 'brokerage', 0)],
      expenses: [monthlyExpense(4_700)],
    })

    expect([projection.months[0]!.savedCents, projection.months[0]!.closingCents]).toEqual([50_000, [80_000, 50_000]])
    expect(projection.shortfalls).toEqual([])
  })
})

describe('the employer match', () => {
  const four = percent(0.04)
  const two = percent(0.02)
  const three = percent(0.03)

  // A counts its own 200.00 and C's 150.00, of which 300.00 is within 6% of pay.
  it('counts savings into a workplace account without a match', () => {
    const projection = saving(
      [contribution('a', { amount: four, match: half() }), contribution('c', { amount: three })],
      { types: { a: '401k', c: 'roth401k' } },
    )

    expect(projection.months[0]!.matchCents).toBe(15_000)
    expect(projection.months[0]!.closingCents).toEqual([465_000, 35_000, 15_000])
  })

  // A counts 200.00 and 150.00, cut to 300.00, at 50%. B counts its own 100.00 at 100%.
  it('gives the unmatched account to the first matched account in the list', () => {
    const contributions = [
      contribution('b', { amount: two, match: { rate: 1, upToShare: 0.03 } }),
      contribution('c', { amount: three }),
      contribution('a', { amount: four, match: half() }),
    ]
    const projection = saving(contributions, { types: { a: '401k', b: '403b', c: 'roth401k' } })

    expect(posted(projection, 'match', 'save-a')).toEqual([15_000])
    expect(posted(projection, 'match', 'save-b')).toEqual([10_000])
  })

  it('does not count savings from another salary', () => {
    const second = salary(5_000, { id: 'second' })
    const projection = saving(
      [contribution('a', { amount: four, match: half() }), contribution('c', { amount: three, incomeId: 'second' })],
      { types: { a: '401k', c: 'roth401k' }, incomes: [salary(), second] },
    )

    expect(projection.months[0]!.matchCents).toBe(10_000)
  })

  it('counts only its own account on a health savings account, and never counts one', () => {
    const contributions = [
      contribution('h', { amount: two, match: half(null) }),
      contribution('a', { amount: four, match: half(null) }),
      contribution('c', { amount: three }),
    ]
    const projection = saving(contributions, { types: { h: 'hsa', a: '401k', c: 'roth401k' } })
    const unmatched = saving(
      [contribution('a', { amount: four, match: half(null) }), contribution('h', { amount: two })],
      { types: { a: '401k', h: 'hsa' } },
    )

    expect(posted(projection, 'match', 'save-h')).toEqual([5_000])
    expect(posted(projection, 'match', 'save-a')).toEqual([17_500])
    expect(unmatched.months[0]!.matchCents).toBe(10_000)
  })

  // A stored plan can hold this, although the form does not offer it.
  it('adds nothing to an account whose type has no match', () => {
    const projection = saving([contribution('a', { match: half() })], { types: { a: 'brokerage' } })

    expect([projection.months[0]!.savedCents, projection.months[0]!.matchCents]).toEqual([50_000, 0])
  })

  it('counts what was saved, not what was wanted', () => {
    const [month] = saving(
      [contribution('b', { amount: percent(0.9) }), contribution('a', { amount: percent(0.5), match: half(null) })],
      { types: { a: 'hsa', b: 'brokerage' } },
    ).months

    // Only 500.00 of the pay is left for the second saving.
    expect(month!.matchCents).toBe(25_000)
  })

  it('counts from the plan start a saving tied to a salary that starts later', () => {
    const projection = saving([contribution('a', { amount: fixed(500, 'monthly', { kind: 'custom', rate: 0.03 }) })], {
      incomes: [salary(5_000, { start: from('2028-01') })],
      months: 13,
    })

    expect(posted(projection, 'contribution', 'save-a').slice(11)).toEqual([0, 51_500])
  })
})

describe('saving from what is left', () => {
  const ira = fromRest('ira', fixed(500))
  const brokerage = fromRest('b', fixed(400))

  it('fills each saving in its order, the last with what remains', () => {
    const [month] = leftOver({ contributions: [ira, brokerage] }).months

    expect(month!.closingCents).toEqual([500_000, 50_000, 20_000, 0])
    expect([month!.savedCents, month!.paycheckSavedCents, month!.refillCents, month!.restCents]).toEqual([
      70_000, 0, 0, 0,
    ])
  })

  it('fills them the other way round in the other order', () => {
    const [month] = leftOver({ contributions: [brokerage, ira] }).months

    expect(month!.closingCents).toEqual([500_000, 30_000, 40_000, 0])
  })

  it('pays both in full when they want exactly what is left', () => {
    const [month] = leftOver({ pay: 900, contributions: [ira, brokerage] }).months

    expect([month!.closingCents, month!.restCents]).toEqual([[500_000, 50_000, 40_000, 0], 0])
  })

  it('takes a share of the pay of the month, from what is left', () => {
    const [month] = leftOver({
      contributions: [fromRest('ira', percent(0.5), { incomeId: 'salary' })],
      expenses: [monthlyExpense(400)],
    }).months

    // Half of the pay is 350.00 and only 300.00 is left.
    expect([month!.savedCents, month!.closingCents]).toEqual([30_000, [500_000, 30_000, 0, 0]])
  })

  // Born June 1967 and retiring at 60: the salary pays in January to May 2027, the pension throughout.
  it('keeps a saving with no salary to stop with going while money is left over', () => {
    const projection = leftOver({
      members: [member('1967-06', 60)],
      incomes: [yearlySalary(60_000), salary(300, { id: 'pension' })],
      contributions: [fromRest('ira', fixed(100)), fromRest('b', fixed(100), { incomeId: 'salary' })],
      months: 7,
    })

    expect(posted(projection, 'contribution', 'save-ira').slice(4, 7)).toEqual([10_000, 10_000, 10_000])
    expect(posted(projection, 'contribution', 'save-b').slice(4, 7)).toEqual([10_000, 0, 0])
  })

  it('runs from the plan start, also when its income starts later', () => {
    const later = salary(300, { id: 'later', start: from('2027-03') })
    const projection = leftOver({
      incomes: [salary(700), later],
      contributions: [fromRest('ira', fixed(100), { incomeId: 'later' })],
      months: 3,
    })

    expect(posted(projection, 'contribution', 'save-ira')).toEqual([10_000, 10_000, 10_000])
  })

  it('saves nothing in a month that spends more than it earns, however much is invested', () => {
    const projection = leftOver({
      accounts: [
        account('cash', 'cash', 5_000),
        account('ira', 'traditionalIra', 0),
        account('b', 'brokerage', 50_000),
        account('d', 'brokerage', 0),
      ],
      expenses: [monthlyExpense(900)],
      contributions: [fromRest('ira', fixed(500))],
    })
    const [month] = projection.months

    expect([month!.savedCents, month!.refillCents, month!.restCents]).toEqual([0, 0, 0])
    expect(month!.closingCents).toEqual([480_000, 0, 5_000_000, 0])
  })

  it('takes what loans and spending were paid off what is left', () => {
    const [month] = leftOver({
      expenses: [monthlyExpense(100)],
      loans: [loan({ annualRate: 0, paymentCents: 20_000 })],
      contributions: [fromRest('ira', fixed(500))],
    }).months

    expect([month!.savedCents, month!.restCents]).toEqual([40_000, 0])
  })
})

describe('refilling cash and the chosen place', () => {
  // $1,000 in, $700 out each month, and $2,000 more in February.
  const repair = expense({ id: 'repair', amountCents: 200_000, frequency: 'once', start: from('2027-02') })
  const year = () => leftOver({ pay: 1_000, months: 12, expenses: [monthlyExpense(700), repair] })

  it('refills cash to the amount to keep before anything goes to the chosen place', () => {
    const projection = year()

    expect(cashAtEnd(projection).slice(0, 8)).toEqual([
      500_000, 330_000, 360_000, 390_000, 420_000, 450_000, 480_000, 500_000,
    ])
    expect(refills(projection)).toEqual([0, 0, 30_000, 30_000, 30_000, 30_000, 30_000, 20_000, 0, 0, 0, 0])
    expect(rests(projection)).toEqual([30_000, 0, 0, 0, 0, 0, 0, 10_000, 30_000, 30_000, 30_000, 30_000])
    expect(projection.months.at(-1)!.closingCents).toEqual([500_000, 0, 0, 160_000])
    expect(projection.entries.filter((e) => e.kind === 'leftover')[0]).toEqual({
      month: toMonthIndex(START),
      from: 0,
      to: 3,
      cents: 30_000,
      kind: 'leftover',
      sourceId: null,
    })
  })

  it('sends everything to cash until an amount above the balance is reached', () => {
    const projection = leftOver({ cash: 1_000, keep: 2_000, pay: 600, months: 3 })

    expect([refills(projection), rests(projection)]).toEqual([
      [60_000, 40_000, 0],
      [0, 20_000, 60_000],
    ])
  })

  it('refills nothing when the amount to keep is $0', () => {
    const projection = leftOver({ keep: 0, pay: 1_000, months: 3, expenses: [monthlyExpense(700), repair] })

    expect([refills(projection), rests(projection)]).toEqual([
      [0, 0, 0],
      [30_000, 0, 30_000],
    ])
  })

  // 10,000.00 x 1.03 is 10,300.00.
  it('raises the amount to keep with inflation', () => {
    const projection = leftOver({
      cash: 10_000,
      pay: 1_000,
      months: 13,
      assumptions: rates({ inflation: 0.03 }),
    })

    expect([cashAtEnd(projection)[0], cashAtEnd(projection)[12]]).toEqual([1_000_000, 1_030_000])
  })

  it('counts only the cash account that receives income', () => {
    const projection = leftOver({
      accounts: [
        account('cash', 'cash', 0),
        account('ira', 'traditionalIra', 0),
        account('spare', 'savings', 20_000),
        account('d', 'brokerage', 0),
      ],
      keep: 1_000,
      pay: 600,
      months: 2,
    })

    expect([refills(projection), rests(projection)]).toEqual([
      [60_000, 40_000],
      [0, 20_000],
    ])
  })

  it('leaves the rest in cash with no choice, with cash chosen and with the receiving account chosen', () => {
    const balances = ([null, { to: 'cash' }, { to: 'account', accountId: 'cash' }] as const).map((choice) =>
      leftOver({ leftover: choice, months: 3, contributions: [fromRest('ira', fixed(500))] }).months.map((m) => [
        m.closingCents,
        m.restCents,
      ]),
    )

    expect(balances[0]![2]).toEqual([[560_000, 150_000, 0, 0], 20_000])
    expect(balances[1]).toEqual(balances[0])
    expect(balances[2]).toEqual(balances[0])
  })
})

describe('the year that asks where leftover money goes', () => {
  const repair = expense({ id: 'repair', amountCents: 200_000, frequency: 'once', start: from('2027-02') })
  /** From July 2027 to December 2029, with cash at $0 and $100 a month left over while `pay` runs. */
  const fromJuly = (pay: Income) =>
    leftOver({ startMonth: '2027-07', members: [member('1935-01')], cash: 0, incomes: [pay] })
  /** Two calendar years in which a yearly income of so many cents is all that is left. */
  const little = (cents: number) =>
    leftOver({ cash: 0, months: 24, incomes: [income({ amountCents: cents, frequency: 'yearly' })] })

  it('gives the left over of the table and what is left after refilling cash', () => {
    const projection = leftOver({ pay: 1_000, months: 12, expenses: [monthlyExpense(700), repair] })

    expect(leftOverYear(projection, 'future')).toEqual({
      year: 2027,
      firstMonth: toMonthIndex('2027-01'),
      monthCount: 12,
      leftOverCents: 160_000,
      restCents: 160_000,
    })
  })

  it('takes the first full year with money left after refilling, before an earlier partial year', () => {
    expect(leftOverYear(fromJuly(salary(100)), 'future')).toMatchObject({
      year: 2028,
      firstMonth: toMonthIndex('2028-01'),
      monthCount: 12,
      restCents: 120_000,
    })
  })

  it('takes a partial year, with its months, when no full year has any', () => {
    const projection = fromJuly(salary(100, { end: from('2028-01') }))

    expect(leftOverYear(projection, 'future')).toEqual({
      year: 2027,
      firstMonth: toMonthIndex('2027-07'),
      monthCount: 6,
      leftOverCents: 60_000,
      restCents: 60_000,
    })
  })

  it('ignores a rest of 49 cents in every year, and takes one of 50 cents', () => {
    expect(little(49).months.reduce((sum, m) => sum + m.restCents, 0)).toBe(98)
    expect(leftOverYear(little(49), 'future')).toBeNull()
    expect(leftOverYear(little(50), 'future')).toMatchObject({ year: 2027, restCents: 50 })
  })

  it('asks nothing about money that only refills cash', () => {
    const projection = leftOver({ cash: 0, keep: 1_000_000, months: 24 })

    expect(projection.months[0]!.refillCents).toBe(70_000)
    expect(leftOverYear(projection, 'future')).toBeNull()
  })

  it("names the same year in today's and future dollars", () => {
    const projection = leftOver({
      startMonth: '2027-07',
      members: [member('1935-01')],
      cash: 0,
      assumptions: rates({ inflation: 0.03 }),
    })
    const today = leftOverYear(projection, 'today')!
    const future = leftOverYear(projection, 'future')!

    expect([today.year, today.firstMonth, today.monthCount]).toEqual([2028, future.firstMonth, 12])
    expect(today.restCents).toBeLessThan(future.restCents)
    expect(today.leftOverCents).toBe(rollUpYears(projection, 'today')[1]!.leftOverCents)
  })
})

describe('the warning about paycheck savings', () => {
  const spend = (dollars: number, change: Partial<Expense> = {}) => ({ ...monthlyExpense(dollars), ...change })
  /** $5,000 of pay a month, $500 of it saved, and $10,000 of cash. */
  const year = (expenses: Expense[], change: Parameters<typeof saving>[1] = {}) =>
    saving([contribution('a', { match: half() })], {
      accounts: [account('cash', 'cash', 10_000), account('a', '401k', 0)],
      expenses,
      months: 12,
      ...change,
    })

  // 5,000 - 500 - 4,700 leaves 200 to come from cash. Net worth gains 500 + 150 - 200.
  it('gives the amount of the year and its first month', () => {
    const projection = year([spend(4_700)])

    expect(projection.months[0]!.closingCents).toEqual([980_000, 65_000])
    expect(projection.months[0]!.netWorthCents).toBe(1_045_000)
    expect(paycheckWarning(projection, 'future')).toEqual({ month: toMonthIndex(START), year: 2027, cents: 240_000 })
  })

  // 12 x 4,300 and 2,400 more are what twelve months of pay leave after saving.
  it('stays quiet when the year evens out, although December alone is short', () => {
    const tax = spend(2_400, { id: 'tax', frequency: 'yearly', payMonth: 12 })

    expect(paycheckWarning(year([spend(4_300), tax]), 'future')).toBeNull()
  })

  it('stays quiet about spending above pay without paycheck savings', () => {
    const projection = saving([], {
      accounts: [account('cash', 'cash', 100_000)],
      expenses: [spend(6_000)],
      months: 12,
    })

    expect(paycheckWarning(projection, 'future')).toBeNull()
  })

  it('is never more than was saved', () => {
    expect(paycheckWarning(year([spend(6_000)]), 'future')!.cents).toBe(600_000)
  })

  // Spending takes all of what pay leaves after saving, until March 2028 adds $500 a month.
  it('names the first month that was short, in the first year that is', () => {
    const more = spend(500, { id: 'more', start: from('2028-03') })
    const projection = year([spend(4_500), more], { months: 36 })

    expect(paycheckWarning(projection, 'future')).toEqual({
      month: toMonthIndex('2028-03'),
      year: 2028,
      cents: 500_000,
    })
  })

  it('counts loan payments as it counts spending', () => {
    const projection = year([spend(4_000)], { loans: [loan({ annualRate: 0, paymentCents: 70_000 })] })

    expect(paycheckWarning(projection, 'future')!.cents).toBe(240_000)
  })

  // Nothing may be drawn from a 529, so the $500 is short and no savings cover it.
  it('leaves what nothing covers to the shortfall', () => {
    const projection = saving([contribution('a', { amount: fixed(500) })], {
      types: { a: 'plan529' },
      expenses: [spend(5_000)],
    })

    expect(projection.shortfalls.map((s) => s.cents)).toEqual([50_000])
    expect(paycheckWarning(projection, 'future')).toBeNull()
  })

  it('applies to a paycheck saving into a brokerage account as to a 401(k)', () => {
    const projection = saving([contribution('a', { amount: fixed(500) })], {
      accounts: [account('cash', 'cash', 1_000), account('a', 'brokerage', 0)],
      expenses: [spend(4_700)],
    })

    expect(paycheckWarning(projection, 'future')).toEqual({ month: toMonthIndex(START), year: 2027, cents: 20_000 })
  })

  it("names the same month in today's dollars, in today's amount", () => {
    const projection = year([spend(4_700)], { assumptions: rates({ inflation: 0.03 }) })
    const today = paycheckWarning(projection, 'today')!
    const future = paycheckWarning(projection, 'future')!

    expect([today.month, today.year]).toEqual([future.month, future.year])
    expect(today.cents).toBeLessThan(future.cents)
  })
})
