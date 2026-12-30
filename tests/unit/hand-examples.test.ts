import { describe, expect, it } from 'vitest'
import { payoff } from '@/domain/loans'
import { growCents, roundCents } from '@/domain/money'
import { toMonthIndex, toMonthKey } from '@/domain/months'
import { planSchema, type Income, type Loan, type Property } from '@/domain/plan'
import { resolveDateRef } from '@/engines/projection/compile'
import { createLedger, type LedgerEntry } from '@/engines/projection/ledger'
import { simulatePlan } from '@/engines/projection/simulate'
import { rollUpYears, summarizeProjection } from '@/engines/projection/summary'
import {
  START,
  ME,
  account,
  contribution,
  fixed,
  monthlyExpense,
  yearlySalary,
  entered,
  member,
  plan,
  project,
  starter,
  expense,
  income,
  investment,
  rates,
  ONE_PERCENT_A_MONTH,
  from,
  incomeCents,
  loan,
  property,
} from './plans'

describe('hand-worked examples', () => {
  // $1,000 less $400 a month: 600, 200, then $200 short in month 3 and $400 short in month 4.
  it('records what cash cannot cover as a shortfall', () => {
    const projection = project(plan(4, { accounts: [account('cash', 'cash', 1_000)], expenses: [monthlyExpense(400)] }))

    expect(projection.months.map((m) => m.closingCents[0])).toEqual([60_000, 20_000, 0, 0])
    expect(projection.months.map((m) => m.shortfallCents)).toEqual([0, 0, 20_000, 40_000])
    expect(projection.firstShortfallMonth).toBe(toMonthIndex('2027-03'))
    expect(summarizeProjection(projection, 'future').shortfallCents).toBe(60_000)
  })

  // Born January 1997, age 60 is January 2057 and age 95 is January 2092: 30 and 65 years after the start.
  it('pays salary up to but not in the retirement month', () => {
    const projection = project(plan(780, { members: [member('1997-01', 60)], incomes: [yearlySalary(60_000)] }))
    const paid = projection.months.filter((m) => m.incomeCents > 0)

    expect(projection.months).toHaveLength(780)
    expect(paid).toHaveLength(360)
    expect(paid.at(-1)!.month).toBe(toMonthIndex('2056-12'))
  })

  // A: (10,000 - 1,000) x 1.10, (9,900 - 1,000) x 0.80, (7,120 - 1,000) x 1.05. B: 5,000 x 1.01, x 1.02, x 1.00.
  it('asks for each account return month by month', () => {
    const returns = [
      [0, 0, 0],
      [0.1, -0.2, 0.05],
      [0.01, 0.02, 0],
    ]
    const projection = project(
      plan(3, {
        accounts: [account('cash', 'cash', 0), account('a', 'investment', 10_000), account('b', 'investment', 5_000)],
        expenses: [monthlyExpense(1_000)],
      }),
      (accountIndex, monthIndex) => returns[accountIndex]![monthIndex]!,
    )

    expect(projection.months.map((m) => m.closingCents[1])).toEqual([990_000, 712_000, 642_600])
    expect(projection.months.map((m) => m.closingCents[2])).toEqual([505_000, 515_100, 515_100])
  })
})

describe('returns, fees and losses', () => {
  // Draw $1,000, then grow 1%: 9,000 + 90.00, 8,090 + 80.90, 7,170.90 + 71.71.
  it('H2 grows what is left after the month has been paid for', () => {
    const projection = project(
      plan(3, {
        accounts: investment(10_000),
        expenses: [monthlyExpense(1_000)],
        assumptions: rates({ investmentReturn: ONE_PERCENT_A_MONTH }),
      }),
    )

    expect(projection.months.map((m) => m.growthCents)).toEqual([9_000, 8_090, 7_171])
    expect(projection.months.map((m) => m.closingCents[1])).toEqual([909_000, 817_090, 724_261])
  })

  // 10,000 x (1.06^(1/12) - 1) = 48.68, and twelve months make 6% exactly. Dividing by 12 would give 50.00.
  it('H3 compounds twelve months to the yearly return', () => {
    const projection = project(
      plan(12, { accounts: investment(10_000), assumptions: rates({ investmentReturn: 0.06 }) }),
    )

    expect(projection.months[0]!.growthCents).toBe(4_868)
    expect(projection.months[11]!.growthCents).toBe(5_135)
    expect(projection.months[11]!.closingCents[1]).toBe(1_060_000)
  })

  // Growth 100.00, then a fee of 10,100 x (1 - 0.988^(1/12)) = 10.16.
  it('H6 takes the fee from the balance after growth', () => {
    const [month] = project(
      plan(1, {
        accounts: investment(10_000),
        assumptions: rates({ investmentReturn: ONE_PERCENT_A_MONTH, investmentFee: 0.012 }),
      }),
    ).months

    expect([month!.growthCents, month!.feeCents, month!.closingCents[1]]).toEqual([10_000, 1_016, 1_008_984])
  })

  // 10,000 x (0.88^(1/12) - 1) = -105.96.
  it('H7 posts a loss', () => {
    const [month] = project(plan(1, { accounts: investment(10_000, { annualReturn: -0.12 }) })).months

    expect([month!.growthCents, month!.closingCents[1]]).toEqual([-10_596, 989_404])
  })

  it('never loses more than the balance', () => {
    const [month] = project(plan(1, { accounts: investment(100) }), () => -1.5).months

    expect(month!.closingCents[1]).toBe(0)
    expect(month!.growthCents).toBe(-10_000)
  })
})

describe('amounts and dates', () => {
  // $1,000 a year is 100,000 cents: round(100,000 x j / 12) less the same for j - 1, for calendar month j.
  it('H4 spreads a yearly amount over the calendar months', () => {
    const yearly = income({ amountCents: 100_000, frequency: 'yearly' })
    const quarter = [8_333, 8_334, 8_333]

    expect(incomeCents(plan(12, { incomes: [yearly] }))).toEqual([...quarter, ...quarter, ...quarter, ...quarter])
    expect(incomeCents(plan(3, { startMonth: '2027-02', incomes: [yearly] }))).toEqual([8_334, 8_333])
  })

  // 100 x 1.01^k of spending, so 100.00 in today's dollars each month. Closing balances divide by 1.01^(k+1).
  it("H5 follows inflation and reads back in today's dollars", () => {
    const projection = project(
      plan(4, {
        accounts: [account('cash', 'cash', 1_000)],
        expenses: [expense({ amountCents: 10_000, growth: { kind: 'planExpenseGrowth' } })],
        assumptions: rates({ inflation: ONE_PERCENT_A_MONTH }),
      }),
    )
    const months = projection.months

    expect(months.map((m) => m.spendingCents)).toEqual([10_000, 10_100, 10_201, 10_303])
    expect(months.map((m) => m.closingCents[0])).toEqual([90_000, 79_900, 69_699, 59_396])
    expect(months.map((m) => Math.round(m.spendingCents / m.flowIndex))).toEqual([10_000, 10_000, 10_000, 10_000])
    expect(months.map((m) => Math.round(m.netWorthCents / m.balanceIndex))).toEqual([89_109, 78_326, 67_649, 57_078])
  })

  // $2,000 x 26 = $52,000 a year and $100 x 52 = $5,200 a year, spread like any yearly amount.
  it('H9 turns weekly and two-weekly amounts into yearly ones', () => {
    const biweekly = incomeCents(plan(12, { incomes: [income({ amountCents: 200_000, frequency: 'biweekly' })] }))
    const weekly = incomeCents(plan(12, { incomes: [income({ amountCents: 10_000, frequency: 'weekly' })] }))

    expect(biweekly.slice(0, 3)).toEqual([433_333, 433_334, 433_333])
    expect(biweekly.reduce((sum, cents) => sum + cents)).toBe(5_200_000)
    expect(weekly.slice(0, 3)).toEqual([43_333, 43_334, 43_333])
  })

  // 1,000 x 1.03^(k/12), with k counted from July 2027, when the item starts.
  it('H10 counts a custom rate from the month the item starts', () => {
    const cents = incomeCents(
      plan(24, {
        incomes: [income({ frequency: 'monthly', growth: { kind: 'custom', rate: 0.03 }, start: from('2027-07') })],
      }),
    )

    expect(cents.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0])
    expect([cents[6], cents[7], cents[18]]).toEqual([100_000, 100_247, 103_000])
  })

  // 24 months after the plan starts, 10,000 x 1.025^2 = 10,506.25.
  it('H11 grows a one-time amount only when it follows something', () => {
    const once = (growth: Income['growth']) =>
      incomeCents(
        plan(36, {
          incomes: [income({ amountCents: 1_000_000, frequency: 'once', growth, start: from('2029-01') })],
          assumptions: rates({ inflation: 0.025 }),
        }),
      )
    const only = (cents: number) => Array.from({ length: 36 }, (_, k) => (k === 24 ? cents : 0))

    expect(once({ kind: 'inflation' })).toEqual(only(1_050_625))
    expect(once({ kind: 'none' })).toEqual(only(1_000_000))
    expect(once({ kind: 'custom', rate: 0.1 })).toEqual(only(1_000_000))
  })

  // Starting 24 months after the plan, 1,000 x 1.025^2 is exactly 1,050.625, a half-cent tie that rounds up.
  // Floating point computes a little less and would give 1,050.62. The next month is 1,000 x 1.025^(25/12).
  it('H12 enters a later amount in plan-start dollars', () => {
    const cents = incomeCents(
      plan(26, {
        incomes: [income({ frequency: 'monthly', growth: { kind: 'inflation' }, start: from('2029-01') })],
        assumptions: rates({ inflation: 0.025 }),
      }),
    )

    expect(cents.slice(24)).toEqual([105_063, 105_279])
  })

  // Born January 1987: age 40 is January 2027 and age 41 is January 2028.
  it('starts and ends an item at an age', () => {
    const cents = incomeCents(
      plan(36, {
        members: [member('1987-01', 65, 43)],
        incomes: [
          income({
            frequency: 'monthly',
            start: { at: 'age', memberId: ME, age: 41 },
            end: { at: 'age', memberId: ME, age: 42 },
          }),
        ],
      }),
    )

    expect(cents).toEqual(Array.from({ length: 36 }, (_, k) => (k >= 12 && k < 24 ? 100_000 : 0)))
  })

  it('posts nothing for an empty interval or a one-time date outside the plan', () => {
    const projection = project(
      plan(12, {
        incomes: [
          income({ id: 'same', start: from('2027-03'), end: from('2027-03') }),
          income({ id: 'backwards', start: from('2027-06'), end: from('2027-03') }),
          income({ id: 'before', frequency: 'once', start: from('2026-12') }),
          income({ id: 'at-end', frequency: 'once', start: { at: 'planEnd' } }),
        ],
      }),
    )

    expect(projection.months.every((m) => m.incomeCents === 0)).toBe(true)
  })

  // Born January 1960, age 60 was January 2020, seven years before the plan starts.
  it('never pays income that ended at a retirement before the plan starts', () => {
    const cents = incomeCents(plan(12, { members: [member('1960-01', 60, 68)], incomes: [yearlySalary(60_000)] }))

    expect(cents).toEqual(Array(12).fill(0))
  })

  // 3% counted from January 2026: January 2027 posts 1,000 x 1.03, February 1,000 x 1.03^(13/12) = 1,032.54.
  it('posts no months before the plan starts', () => {
    const cents = incomeCents(
      plan(2, {
        incomes: [income({ frequency: 'monthly', growth: { kind: 'custom', rate: 0.03 }, start: from('2026-01') })],
      }),
    )

    expect(cents).toEqual([103_000, 103_254])
  })

  // The plan's own salary rate counts from the plan start, like inflation: 1,000 x 1.03 a year later.
  it("counts the plan's salary growth from the plan start", () => {
    const cents = incomeCents(
      plan(13, {
        incomes: [income({ frequency: 'monthly', growth: { kind: 'planSalaryGrowth' }, start: from('2028-01') })],
        assumptions: { ...plan(1).assumptions, salaryGrowth: entered({ follow: 'none', rate: 0.03 }) },
      }),
    )

    expect(cents[12]).toBe(103_000)
  })
})

// The first year of the salary plan, worked out apart from the engine with 50-digit decimals.
describe('yearly rows', () => {
  const projection = () =>
    project(
      starter({
        birthMonth: '1992-01',
        retirementAge: 60,
        cashCents: 2_000_000,
        investmentCents: 10_000_000,
        yearlyIncomeCents: 6_000_000,
        yearlySpendingCents: 3_600_000,
      }),
    )
  const firstYear = (mode: 'today' | 'future') => {
    const row = rollUpYears(projection(), mode)[0]!
    return [
      row.incomeCents,
      row.spendingCents,
      row.leftOverCents,
      row.growthAfterFeesCents,
      row.cashCents,
      row.investmentCents,
      row.netWorthCents,
    ].map(Math.round)
  }

  it('adds up a year in future dollars', () => {
    expect(firstYear('future')).toEqual([6_068_443, 3_641_066, 2_427_377, 600_001, 4_427_377, 10_600_001, 15_027_378])
  })

  // Flows divide by the index of their month and balances by the index a month later.
  it("adds up the same year in today's dollars", () => {
    expect(firstYear('today')).toEqual([6_000_000, 3_600_000, 2_400_000, 591_974, 4_319_392, 10_341_464, 14_660_857])
  })

  it('labels a partial year by its first month and month count', () => {
    const rows = rollUpYears(project(plan(14, { startMonth: '2027-01' })), 'future')

    expect(rows.map((r) => [r.year, r.firstMonth, r.monthCount])).toEqual([
      [2027, toMonthIndex('2027-01'), 12],
      [2028, toMonthIndex('2028-01'), 2],
    ])
  })
})

describe('rows with loans and property', () => {
  // Cash 5,000 + 5,000 of pay - 2,000 paid - 1,000 spent. The loan charges 100.00 and keeps 8,100.
  const owing = () =>
    project(
      plan(1, {
        accounts: [account('cash', 'cash', 5_000), account('k', '401k', 10_000), account('b', 'brokerage', 1)],
        incomes: [income({ amountCents: 500_000, frequency: 'monthly' })],
        expenses: [monthlyExpense(1_000)],
        loans: [loan()],
        properties: [property({ change: { kind: 'none' } })],
        assumptions: rates({ inflation: ONE_PERCENT_A_MONTH }),
      }),
    )
  const row = (mode: 'today' | 'future') => rollUpYears(owing(), mode)[0]!.months[0]!

  it('shows payments, retirement accounts, property and what is owed', () => {
    expect(row('future')).toEqual({
      month: toMonthIndex(START),
      incomeCents: 500_000,
      matchCents: 0,
      loanPaymentCents: 200_000,
      spendingCents: 100_000,
      savedCents: 0,
      leftOverCents: 200_000,
      shortfallCents: 0,
      growthAfterFeesCents: 0,
      cashCents: 700_000,
      investmentCents: 1_000_100,
      retirementCents: 1_000_000,
      propertyCents: 40_000_000,
      owedCents: 810_000,
      netWorthCents: 40_890_100,
    })
  })

  // Payments are made at the start of the month. Property and debts are read at its end, 1% later.
  it("reads payments at the month's own prices and what is owed at the next", () => {
    const today = row('today')

    expect([today.loanPaymentCents, today.leftOverCents].map(Math.round)).toEqual([200_000, 200_000])
    expect([today.owedCents, today.propertyCents].map(Math.round)).toEqual([801_980, 39_603_960])
  })

  it('counts property and debts in net worth but not in what is left to spend', () => {
    const summary = summarizeProjection(owing(), 'future')

    expect([summary.finalNetWorthCents, summary.leftAtEndCents]).toEqual([40_890_100, 1_700_100])
  })

  // 30 cents short on the loan and 30 on the spending make 60 in the month.
  it('shows a month as short from 50 cents of payments and spending together', () => {
    const projection = project(
      plan(1, {
        accounts: [account('cash', 'cash', 400)],
        expenses: [expense({ amountCents: 30 })],
        loans: [loan({ annualRate: 0, paymentCents: 40_030 })],
      }),
    )

    expect(projection.shortfalls.map((s) => s.cents)).toEqual([30, 30])
    expect(summarizeProjection(projection, 'future').shortfallCents).toBe(60)
    expect(rollUpYears(projection, 'future')[0]!.shortfallCents).toBe(60)
  })

  // 100 accounts of $1 trillion pass the exact numbers, although less the debts they would not.
  it('refuses assets or debts that add up past what can be held exactly', () => {
    const accounts = Array.from({ length: 100 }, (_, index) => account(`${index}`, 'cash', 1_000_000_000_000))
    const loans = Array.from({ length: 50 }, (_, index) =>
      loan({ id: `${index}`, balanceCents: 100_000_000_000_000, annualRate: 0, paymentCents: 0 }),
    )

    expect(simulatePlan(plan(1, { accounts, loans }))).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('a year with savings', () => {
  // Each month: 5,000 of pay, 500 into the 401(k) with 150 of match, 3,800 spent, 300 into the IRA and 400 left for
  // the brokerage account once cash, $200 short of its $1,000, was refilled in January.
  const year = () =>
    project(
      plan(12, {
        accounts: [
          account('cash', 'cash', 800),
          account('k', '401k', 0),
          account('ira', 'rothIra', 0),
          account('b', 'brokerage', 0),
        ],
        incomes: [income({ amountCents: 500_000, frequency: 'monthly' })],
        expenses: [monthlyExpense(3_800)],
        contributions: [
          contribution('k', { match: { rate: 0.5, upToShare: 0.06 } }),
          contribution('ira', { from: 'leftover', incomeId: null, amount: fixed(300) }),
        ],
        cashToKeep: { value: 100_000, source: 'entered' },
        leftover: { to: 'account', accountId: 'b' },
      }),
    )

  it('adds up savings, match and what is left over in the yearly row', () => {
    const projection = year()
    const [row] = rollUpYears(projection, 'future')

    expect(row).toMatchObject({
      incomeCents: 6_000_000,
      matchCents: 180_000,
      spendingCents: 4_560_000,
      savedCents: 960_000,
      leftOverCents: 480_000,
      cashCents: 100_000,
      retirementCents: 1_140_000,
      investmentCents: 1_600_000,
      netWorthCents: 1_700_000,
    })
    expect(projection.months.slice(0, 2).map((m) => [m.refillCents, m.restCents])).toEqual([
      [20_000, 20_000],
      [0, 40_000],
    ])
  })
})

describe('spending and shortfalls', () => {
  // 500 from cash, then 1,000 from the first investment account and 300 from the second.
  it('H14 draws cash first, then investments in the order they were created', () => {
    const accounts = [
      account('a', 'investment', 1_000),
      account('b', 'investment', 1_000),
      account('cash', 'cash', 500),
    ]
    const [month] = project(plan(1, { accounts, expenses: [monthlyExpense(1_800)] })).months

    expect(month!.closingCents).toEqual([0, 70_000, 0])
  })

  // $700 of cash pays the first $500 expense and $200 of the second.
  it('records each shortfall against the expense that was not covered', () => {
    const input = plan(2, {
      accounts: [account('cash', 'cash', 700)],
      expenses: [expense({ id: 'rent', amountCents: 50_000 }), expense({ id: 'travel', amountCents: 50_000 })],
    })
    const month = toMonthIndex(START)

    expect(project(input).shortfalls).toEqual([
      { month, kind: 'expense', sourceId: 'travel', cents: 30_000 },
      { month: month + 1, kind: 'expense', sourceId: 'rent', cents: 50_000 },
      { month: month + 1, kind: 'expense', sourceId: 'travel', cents: 50_000 },
    ])
  })

  it('keeps no entries at the summary level of detail', () => {
    const input = plan(1, { accounts: [account('cash', 'cash', 1_000)], expenses: [monthlyExpense(400)] })

    expect(project(input).entries).toEqual([
      { month: toMonthIndex(START), from: 0, to: 'expense', cents: 40_000, kind: 'expense', sourceId: 'spending' },
    ])
    expect(simulatePlan(input, { detail: 'summary' })).toMatchObject({ ok: true, projection: { entries: [] } })
  })
})

describe('dates', () => {
  // Born January 1987, retiring at 60 and planned to 95.
  it('resolves every kind of date to a month', () => {
    const input = plan(12, { members: [member('1987-01', 60)] })
    const month = (ref: Parameters<typeof resolveDateRef>[0]) => toMonthKey(resolveDateRef(ref, input))

    expect(month({ at: 'planStart' })).toBe('2027-01')
    expect(month({ at: 'planEnd' })).toBe('2082-01')
    expect(month({ at: 'month', month: '2030-06' })).toBe('2030-06')
    expect(month({ at: 'age', memberId: ME, age: 50 })).toBe('2037-01')
    expect(month({ at: 'retirement', memberId: ME })).toBe('2047-01')
  })
})

describe('loans', () => {
  const borrowing = (months: number, change: Partial<Loan> = {}) =>
    project(plan(months, { accounts: [account('cash', 'cash', 30_000)], loans: [loan(change)] }))
  const interest = (p: ReturnType<typeof project>) => p.months.map((m) => m.interestCents)
  const owed = (p: ReturnType<typeof project>) => p.months.map((m) => m.owedCents[0])
  const paid = (p: ReturnType<typeof project>) => p.entries.filter((e) => e.kind === 'loanPayment').map((e) => e.cents)

  // $10,000 at 12% paying $2,000: 100.00, 81.00, 61.81, 42.43, 22.85 and 3.08 of interest.
  it('H15 pays a loan off to the cent and posts nothing afterwards', () => {
    const projection = borrowing(8)
    const month = toMonthIndex(START)

    expect(interest(projection)).toEqual([10_000, 8_100, 6_181, 4_243, 2_285, 308, 0, 0])
    expect(owed(projection)).toEqual([810_000, 618_100, 424_281, 228_524, 30_809, 0, 0, 0])
    expect(paid(projection)).toEqual([200_000, 200_000, 200_000, 200_000, 200_000, 31_117])
    expect(projection.months.map((m) => m.loanPaymentCents).slice(5)).toEqual([31_117, 0, 0])
    expect(interest(projection).reduce((sum, cents) => sum + cents)).toBe(31_117)
    expect(projection.entries.slice(0, 2)).toEqual([
      { month, from: 1, to: 'interest', cents: 10_000, kind: 'interest', sourceId: 'loan' },
      { month, from: 0, to: 1, cents: 200_000, kind: 'loanPayment', sourceId: 'loan' },
    ])
    expect(projection.entries.every((e) => e.month < month + 6)).toBe(true)
    expect(projection.loans).toEqual([{ id: 'loan', kind: 'other', name: 'Loan' }])
    // Cash of $28,000 less $8,100 owed.
    expect(projection.months[0]!.netWorthCents).toBe(1_990_000)
    expect(projection.months[0]!.closingCents).toEqual([2_800_000])
  })

  // Interest of 200.00, 201.00 and 202.02 against payments of 150.00.
  it('H16 lets a debt grow when the payment is below the interest', () => {
    const projection = borrowing(3, { annualRate: 0.24, paymentCents: 15_000 })

    expect(owed(projection)).toEqual([1_005_000, 1_010_100, 1_015_302])
  })

  it('H17 pays $20,000 at 6% in 60 months, as the payoff line says', () => {
    const terms: Partial<Loan> = { balanceCents: 2_000_000, annualRate: 0.06, paymentCents: 38_666 }
    const projection = borrowing(72, terms)
    const payments = paid(projection)

    expect(interest(projection)[0]).toBe(10_000)
    expect(owed(projection)[0]).toBe(1_971_334)
    expect(payments).toHaveLength(60)
    expect(payments.at(-1)).toBe(38_641)
    expect(interest(projection).reduce((sum, cents) => sum + cents)).toBe(319_935)
    expect(owed(projection).indexOf(0)).toBe(59)
    expect(payoff(loan(terms), toMonthIndex(START))).toEqual({
      month: projection.months[59]!.month,
      interestCents: 319_935,
    })
  })

  // $100.00 of interest each month.
  it.each([
    [10_000, 1_000_000],
    [10_001, 999_999],
    [9_999, 1_000_001],
  ])('H18 a payment of %i cents against that interest leaves %i cents owed', (paymentCents, left) => {
    expect(owed(borrowing(1, { paymentCents }))).toEqual([left])
  })

  it('charges no interest at 0%, and posts nothing for a loan with nothing owed', () => {
    const free = borrowing(1, { annualRate: 0 })
    const none = borrowing(2, { balanceCents: 0 })

    expect([interest(free), owed(free)]).toEqual([[0], [800_000]])
    expect([none.entries, interest(none), owed(none)]).toEqual([[], [0, 0], [0, 0]])
    expect(none.months.map((m) => m.loanPaymentCents)).toEqual([0, 0])
  })

  it('pays the loan in full and leaves the spending short', () => {
    const projection = project(
      plan(1, {
        accounts: [account('cash', 'cash', 500)],
        expenses: [monthlyExpense(300)],
        loans: [loan({ annualRate: 0, paymentCents: 40_000 })],
      }),
    )

    expect(projection.shortfalls).toEqual([
      { month: toMonthIndex(START), kind: 'expense', sourceId: 'spending', cents: 20_000 },
    ])
    expect(owed(projection)).toEqual([960_000])
  })

  // $400 at 12%: $4.00 of interest, then $1.04 on the $104.00 still owed.
  it('H19 records what cannot be paid on a loan, which stays owed and earns interest', () => {
    const projection = project(
      plan(2, {
        accounts: [account('cash', 'cash', 300)],
        loans: [loan({ balanceCents: 40_000, paymentCents: 40_000 })],
      }),
    )
    const month = toMonthIndex(START)

    expect(paid(projection)).toEqual([30_000])
    expect(owed(projection)).toEqual([10_400, 10_504])
    expect(projection.shortfalls).toEqual([
      { month, kind: 'loan', sourceId: 'loan', cents: 10_000 },
      { month: month + 1, kind: 'loan', sourceId: 'loan', cents: 10_504 },
    ])
    expect(projection.months.map((m) => m.shortfallCents)).toEqual([10_000, 10_504])
    expect(projection.months.map((m) => m.closingCents[0])).toEqual([0, 0])
    expect(projection.firstShortfallMonth).toBe(month)
  })

  it('never pays a loan from a 529', () => {
    const projection = project(
      plan(1, {
        accounts: [account('cash', 'cash', 100), account('school', 'plan529', 1_000)],
        loans: [loan({ annualRate: 0, paymentCents: 40_000 })],
      }),
    )

    expect(projection.months[0]!.closingCents).toEqual([0, 100_000])
    expect(projection.months[0]!.shortfallCents).toBe(30_000)
  })

  // Cash covers the first $500 payment and $200 of the second.
  it('pays loans in the order of the list', () => {
    const loans = ['first', 'second'].map((id) => loan({ id, annualRate: 0, paymentCents: 50_000 }))
    const projection = project(plan(1, { accounts: [account('cash', 'cash', 700)], loans }))

    expect(projection.shortfalls).toEqual([
      { month: toMonthIndex(START), kind: 'loan', sourceId: 'second', cents: 30_000 },
    ])
  })

  it('refuses a debt that grows past what can be held exactly', () => {
    const loans = [loan({ balanceCents: 100_000_000_000_000, annualRate: 0.5, paymentCents: 0 })]

    expect(simulatePlan(plan(600, { loans }))).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('property', () => {
  const owning = (change: Partial<Property> = {}, assumptions = plan(1).assumptions) =>
    project(plan(12, { properties: [property(change)], assumptions }))
  const changes = (p: ReturnType<typeof project>) => p.months.map((m) => m.valueChangeCents)
  const values = (p: ReturnType<typeof project>) => p.months.map((m) => m.propertyCents[0])

  // 400,000 x (1.03^(1/12) - 1) = 986.51, then the same share of 400,986.51.
  it('H20 raises a home by its yearly rate', () => {
    const projection = owning()
    const month = toMonthIndex(START)

    expect(changes(projection).slice(0, 2)).toEqual([98_651, 98_894])
    expect(values(projection)[11]).toBe(41_200_000)
    expect(projection.months[11]!.netWorthCents).toBe(41_200_000)
    expect(projection.months[0]!.closingCents).toEqual([0])
    expect(projection.entries[0]).toEqual({
      month,
      from: 'market',
      to: 1,
      cents: 98_651,
      kind: 'valueChange',
      sourceId: null,
    })
    expect(projection.properties).toEqual([{ id: 'home', kind: 'home', name: 'Home' }])
  })

  it('H21 lowers a car by its yearly rate', () => {
    const projection = owning({ kind: 'vehicle', valueCents: 3_000_000, change: { kind: 'custom', rate: -0.15 } })

    expect(changes(projection).slice(0, 2)).toEqual([-40_356, -39_813])
    expect(values(projection)[11]).toBe(2_550_000)
    expect(projection.entries[0]).toMatchObject({ from: 1, to: 'market', cents: 40_356 })
  })

  it('follows the inflation of the plan, or stays as it is', () => {
    const inflation = rates({ inflation: 0.03 })

    expect(values(owning({ change: { kind: 'inflation' } }, inflation))[11]).toBe(41_200_000)
    const same = owning({ change: { kind: 'none' } }, inflation)
    expect([changes(same), same.entries]).toEqual([Array(12).fill(0), []])
    expect(values(same)[11]).toBe(40_000_000)
  })

  // The home is worth 400 times what is spent, and none of it pays.
  it('is never spent', () => {
    const projection = project(
      plan(1, { expenses: [monthlyExpense(1_000)], properties: [property({ change: { kind: 'none' } })] }),
    )

    expect(projection.months[0]!.shortfallCents).toBe(100_000)
    expect(projection.months[0]!.propertyCents).toEqual([40_000_000])
    expect(projection.months[0]!.netWorthCents).toBe(40_000_000)
  })

  // Pools are numbered accounts, loans, then properties: the home is pool 3 and the car pool 4.
  it('moves only when its value changes', () => {
    const projection = project(
      plan(24, {
        accounts: [account('cash', 'cash', 1_000), account('a', 'investment', 1_000)],
        incomes: [income({ amountCents: 50_000, frequency: 'monthly' })],
        expenses: [monthlyExpense(900)],
        loans: [loan()],
        properties: [property(), property({ id: 'car', change: { kind: 'custom', rate: -0.15 } })],
        assumptions: rates({ investmentReturn: 0.06, investmentFee: 0.01 }),
      }),
    )
    const touching = projection.entries.filter((e) => [e.from, e.to].some((pool) => pool === 3 || pool === 4))

    expect(touching).toHaveLength(48)
    expect(new Set(touching.map((e) => e.kind))).toEqual(new Set(['valueChange']))
  })

  it('refuses a value that grows past what can be held exactly', () => {
    const properties = [property({ valueCents: 100_000_000_000_000, change: { kind: 'custom', rate: 0.5 } })]

    expect(simulatePlan(plan(600, { properties }))).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('a yearly amount paid in one month', () => {
  const bonus = income({ amountCents: 1_000_000, frequency: 'yearly', growth: { kind: 'inflation' }, payMonth: 3 })
  const paid = (startMonth: string) =>
    project(plan(36, { startMonth, incomes: [bonus], assumptions: rates({ inflation: 0.03 }) }))
      .months.filter((m) => m.incomeCents > 0)
      .map((m) => [toMonthKey(m.month), m.incomeCents])

  // 10,000 x 1.03^(2/12) and x 1.03^(14/12).
  it('H22 posts a bonus whole in March, grown to that month', () => {
    expect(paid('2027-01').slice(0, 2)).toEqual([
      ['2027-03', 1_004_939],
      ['2028-03', 1_035_087],
    ])
    expect(paid('2027-01')).toHaveLength(3)
  })

  // March 2027 has passed, so the first is 11 months in: 10,000 x 1.03^(11/12).
  it('waits for next year when the month has passed', () => {
    expect(paid('2027-04')[0]).toEqual(['2028-03', 1_027_466])
  })

  it('posts nothing in the month an item ends', () => {
    const tax = (end: string) =>
      project(
        plan(24, {
          accounts: [account('cash', 'cash', 100_000)],
          expenses: [expense({ amountCents: 240_000, frequency: 'yearly', payMonth: 12, end: from(end) })],
        }),
      ).months.map((m) => m.spendingCents)
    const december = (spent: number[]) => spent.flatMap((cents, index) => (cents === 0 ? [] : [[index, cents]]))

    expect(december(tax('2027-12'))).toEqual([])
    expect(december(tax('2028-01'))).toEqual([[11, 240_000]])
  })
})

describe('the ledger', () => {
  const entry = (change: Partial<LedgerEntry>): LedgerEntry => ({
    month: 0,
    from: 0,
    to: 'expense',
    cents: 1,
    kind: 'expense',
    sourceId: null,
    ...change,
  })

  it('refuses amounts that are not whole, safe and non-negative, and overdrafts', () => {
    const ledger = createLedger([{ balanceCents: 100, debt: false }], 'full')

    for (const cents of [0.5, -1, 2 ** 53, Number.NaN, 101]) {
      expect(() => ledger.post(entry({ cents }))).toThrow()
    }
    expect(() => ledger.post(entry({ from: 'income', to: 1 }))).toThrow()
    expect(ledger.balances).toEqual([100])
    expect(ledger.entries).toEqual([])
  })

  it('keeps a debt at zero or below', () => {
    const ledger = createLedger(
      [
        { balanceCents: 100, debt: false },
        { balanceCents: -50, debt: true },
      ],
      'full',
    )

    expect(() => ledger.post(entry({ to: 1, cents: 51, kind: 'loanPayment' }))).toThrow()
    ledger.post(entry({ from: 1, to: 'interest', cents: 10, kind: 'interest' }))
    ledger.post(entry({ to: 1, cents: 60, kind: 'loanPayment' }))
    expect(ledger.balances).toEqual([40, 0])
  })

  it('moves the same money at both levels of detail', () => {
    const [full, summary] = (['full', 'summary'] as const).map((detail) => {
      const pools = [100, 0].map((balanceCents) => ({ balanceCents, debt: false }))
      const ledger = createLedger(pools, detail)
      ledger.post(entry({ to: 1, cents: 40 }))
      return ledger
    })

    expect(full!.balances).toEqual([60, 40])
    expect(summary!.balances).toEqual([60, 40])
    expect([full!.entries.length, summary!.entries.length]).toEqual([1, 0])
  })
})

describe('rounding', () => {
  // 1,000 x 1.025^2 is exactly 1,050.625. Floating point computes a little less and gives 1,050.62.
  it('rounds an exact half cent up after whole years', () => {
    expect(growCents(100_000, 0.025, 24)).toBe(105_063)
    expect(growCents(100_000, 0.025, 0)).toBe(100_000)
  })

  it('rounds half away from zero and never gives negative zero', () => {
    expect([roundCents(0.5), roundCents(-0.5), roundCents(-0.4)]).toEqual([1, -1, 0])
  })
})

// Each total was also worked out apart from the engine, with 50-digit decimals and the same posting rules.
describe('starter plan outcomes', () => {
  it('runs short in December 2028', () => {
    const projection = project(starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 }))
    const today = summarizeProjection(projection, 'today')

    expect(projection.firstShortfallMonth).toBe(toMonthIndex('2028-12'))
    expect(today.shortfallAge).toBe(68)
    expect(Math.round(today.shortfallCents)).toBe(31_255_048)
    expect(summarizeProjection(projection, 'future').shortfallCents).toBe(45_977_385)
  })

  it('lasts to the end age with money left', () => {
    const projection = project(
      starter({ cashCents: 10_000_000, investmentCents: 50_000_000, yearlySpendingCents: 2_400_000 }),
    )

    expect(projection.firstShortfallMonth).toBeNull()
    expect(summarizeProjection(projection, 'future').finalNetWorthCents).toBe(78_261_347)
    expect(Math.round(summarizeProjection(projection, 'today').finalNetWorthCents)).toBe(39_199_370)
    expect(summarizeProjection(projection, 'today').endAge).toBe(95)
  })

  it('saves from a salary and still runs short at 82', () => {
    const projection = project(
      starter({
        birthMonth: '1992-01',
        retirementAge: 60,
        cashCents: 2_000_000,
        investmentCents: 10_000_000,
        yearlyIncomeCents: 6_000_000,
        yearlySpendingCents: 3_600_000,
      }),
    )
    const today = summarizeProjection(projection, 'today')

    expect(projection.firstShortfallMonth).toBe(toMonthIndex('2074-03'))
    expect(today.shortfallAge).toBe(82)
    expect(Math.round(today.shortfallCents)).toBe(45_926_507)
  })

  // Age 100 at the start is past the default end age of 95, so the plan covers one more year.
  it('still covers a year for someone past the default end age', () => {
    const input = planSchema.parse(starter({ birthMonth: '1927-01', retirementAge: 65 }))

    expect(input.members[0]!.endAge).toEqual({ value: 101, source: 'default' })
    expect(project(input).months).toHaveLength(12)
  })

  it('says when the numbers grow too large to calculate', () => {
    const input = plan(600, {
      accounts: [account('cash', 'cash', 0), account('a', 'investment', 1_000_000_000_000, { annualReturn: 0.5 })],
    })

    expect(simulatePlan(input)).toEqual({ ok: false, reason: 'too-large' })
  })

  // $1 trillion in and out again each month leaves no balance, but by month 46 the money moved passes the
  // largest exact number, so a total over those months could be wrong.
  it('says when the totals grow too large to add up exactly', () => {
    const trillion = 100_000_000_000_000
    const input = plan(60, {
      incomes: [income({ amountCents: trillion, frequency: 'monthly' })],
      expenses: [expense({ amountCents: trillion })],
    })

    expect(simulatePlan(input)).toEqual({ ok: false, reason: 'too-large' })
  })
})
