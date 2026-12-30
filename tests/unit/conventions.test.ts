import { describe, expect, it, vi } from 'vitest'
import { lowerExpense } from '@/domain/debtAndProperty'
import { DEFAULT_ASSUMPTIONS, planSchema, type Expense, type Income, type PlanDoc } from '@/domain/plan'
import { restartPlan } from '@/domain/restart'
import { ENGINE_VERSION, simulatePlan } from '@/engines/projection/simulate'
import { leftOverYear, paycheckWarning, rollUpYears } from '@/engines/projection/summary'
import { breakdownView } from '@/features/firelab/services/breakdownView'
import {
  START,
  account,
  contribution,
  expense,
  fixed,
  from,
  income,
  incomeCents,
  investment,
  loan,
  member,
  monthlyExpense,
  ONE_PERCENT_A_MONTH,
  percent,
  plan,
  project,
  property,
  rates,
  starter,
  yearlySalary,
} from './plans'

// One test for each rule of docs/FINANCIAL_ENGINE.md, under the same name. Each uses an input where the
// opposite rule gives a different number, noted in its comment.

const closing = (input: Parameters<typeof project>[0]) => project(input).months[0]!.closingCents

const monthly = (change: Partial<Income> = {}) => income({ frequency: 'monthly', ...change })

const once = (month: string, cents: number) => ({
  frequency: 'once' as const,
  amountCents: cents,
  start: from(month),
})

/** Four months of spending that follows 1% monthly inflation, paid from $1,000 of cash. Example H5. */
const inflating = () =>
  project(
    plan(4, {
      accounts: [account('cash', 'cash', 1_000)],
      expenses: [expense({ amountCents: 10_000, growth: { kind: 'planExpenseGrowth' } })],
      assumptions: rates({ inflation: ONE_PERCENT_A_MONTH }),
    }),
  )

describe('time', () => {
  // Read from the device clock, the plan would start in 2040.
  it('Time is counted in whole months from the stored start month', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2040-06-15T12:00:00'))
    const months = project(plan(2)).months
    vi.useRealTimers()

    expect(months.map((m) => m.month)).toEqual([2027 * 12, 2027 * 12 + 1])
  })

  // With the end month included there would be four payments.
  it('An interval includes its start month and not its end month', () => {
    const cents = incomeCents(plan(6, { incomes: [monthly({ end: from('2027-04') })] }))

    expect(cents).toEqual([100_000, 100_000, 100_000, 0, 0, 0])
  })

  // Paid in the retirement month, June would be $5,000.
  it('No salary is paid in the retirement month', () => {
    const cents = incomeCents(plan(12, { members: [member('1967-06', 60)], incomes: [yearlySalary(60_000)] }))

    expect(cents.slice(0, 7)).toEqual([500_000, 500_000, 500_000, 500_000, 500_000, 0, 0])
  })

  // Starting a month after the birthday, June 2027 would be 0.
  it('An age begins in the birth month', () => {
    const start = { at: 'age' as const, memberId: 'me', age: 40 }
    const cents = incomeCents(plan(12, { members: [member('1987-06', 65, 41)], incomes: [monthly({ start })] }))

    expect(cents.slice(4, 6)).toEqual([0, 100_000])
  })

  // With the birthday month included there would be 18 months.
  it('The plan ends before the month you reach the end age', () => {
    const projection = project(plan(1, { members: [member('1987-06', 65, 41)] }))

    expect(projection.months).toHaveLength(17)
    expect(projection.months.at(-1)!.month).toBe(2028 * 12 + 4)
  })

  // Posting the twelve months before the plan would add $12,000 to the first month's cash.
  it('Nothing is posted before the plan starts', () => {
    const incomes = [monthly({ growth: { kind: 'custom', rate: 0.03 }, start: from('2026-01') })]
    const [month] = project(plan(1, { incomes })).months

    expect([month!.month, month!.incomeCents, month!.netWorthCents]).toEqual([2027 * 12, 103_000, 103_000])
  })
})

describe('amounts', () => {
  // Posted in January alone, it would be $1,000, then nothing.
  it('A yearly amount is spread evenly over 12 months', () => {
    const cents = incomeCents(plan(12, { incomes: [income({ frequency: 'yearly' })] }))

    expect(cents.slice(0, 3)).toEqual([8_333, 8_334, 8_333])
    expect(cents.reduce((sum, value) => sum + value)).toBe(100_000)
  })

  // Spread over the year, March would be $83.34.
  it('A yearly amount can be paid in one month', () => {
    const cents = incomeCents(plan(12, { incomes: [income({ frequency: 'yearly', payMonth: 3 })] }))

    expect(cents).toEqual([0, 0, 100_000, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  // At four weeks or two paydays a month, these would be $400.00 and $4,000.00.
  it('Weekly and two-weekly amounts are turned into yearly ones', () => {
    const first = (frequency: Income['frequency'], amountCents: number) =>
      incomeCents(plan(1, { incomes: [income({ frequency, amountCents })] }))[0]

    expect(first('weekly', 10_000)).toBe(43_333)
    expect(first('biweekly', 200_000)).toBe(433_333)
  })

  // Spread over the year like a yearly amount, March would be $833.34.
  it('A one-time amount is posted whole in its month', () => {
    const cents = incomeCents(plan(12, { incomes: [income(once('2027-03', 1_000_000))] }))

    expect(cents).toEqual([0, 0, 1_000_000, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  // Counted from the item's own start, the first month would be $1,000.00.
  it('Amounts that follow inflation or a plan rate are entered in plan-start dollars', () => {
    const incomes = [monthly({ growth: { kind: 'inflation' }, start: from('2029-01') })]
    const cents = incomeCents(plan(25, { incomes, assumptions: rates({ inflation: 0.025 }) }))

    expect(cents[24]).toBe(105_063)
  })

  // Counted from the plan start, the first month would be $1,014.89.
  it('Custom and unchanging amounts count from their own start', () => {
    const incomes = [monthly({ growth: { kind: 'custom', rate: 0.03 }, start: from('2027-07') })]

    expect(incomeCents(plan(7, { incomes }))[6]).toBe(100_000)

    // The rate is read to the millionth: 3.00004% is 3%. Read in full, month 13 would be $400 higher.
    const fine = [monthly({ amountCents: 100_000_000_000, growth: { kind: 'custom', rate: 0.0300004 } })]
    expect(incomeCents(plan(13, { incomes: fine }))[12]).toBe(103_000_000_000)
  })
})

describe('month order', () => {
  // Spending first would leave the whole $1,000 short.
  it('Income arrives before spending', () => {
    const projection = project(plan(1, { incomes: [monthly()], expenses: [monthlyExpense(1_000)] }))

    expect(projection.shortfalls).toEqual([])
    expect(projection.months[0]!.closingCents).toEqual([0])
  })

  // Growth before spending would be $100.00.
  it("Growth applies after the month's money has moved", () => {
    const [month] = project(
      plan(1, {
        accounts: investment(10_000),
        expenses: [monthlyExpense(1_000)],
        assumptions: rates({ investmentReturn: ONE_PERCENT_A_MONTH }),
      }),
    ).months

    expect(month!.growthCents).toBe(9_000)
  })

  // Fee first, the fee would be $10.06 and the growth $99.90.
  it('The fee is taken after growth', () => {
    const assumptions = rates({ investmentReturn: ONE_PERCENT_A_MONTH, investmentFee: 0.012 })
    const [month] = project(plan(1, { accounts: investment(10_000), assumptions })).months

    expect([month!.growthCents, month!.feeCents]).toEqual([10_000, 1_016])
  })
})

describe('returns and fees', () => {
  // At 6% / 12 the first month would be $50.00 and the year would close at $10,616.79.
  it('Twelve months of growth make exactly the yearly rate', () => {
    const assumptions = rates({ investmentReturn: 0.06 })
    const { months } = project(plan(12, { accounts: investment(10_000), assumptions }))

    expect(months[0]!.growthCents).toBe(4_868)
    expect(months[11]!.netWorthCents).toBe(1_060_000)
  })

  // At 1.2% / 12 a month the year would close at $9,880.66.
  it('Twelve months of fees take the yearly fee', () => {
    const assumptions = rates({ investmentFee: 0.012 })
    const { months } = project(plan(12, { accounts: investment(10_000), assumptions }))

    expect(months[11]!.netWorthCents).toBe(988_001)
  })

  // Charged the plan's fee, cash would close at $9,989.94.
  it('A cash account pays no plan-wide fee', () => {
    const balance = (annualFee: number | null) =>
      closing(
        plan(1, {
          accounts: [account('cash', 'cash', 10_000, { annualFee })],
          assumptions: rates({ investmentFee: 0.012 }),
        }),
      )

    expect(balance(null)).toEqual([1_000_000])
    expect(balance(0.012)).toEqual([998_994])

    // An account's own fee also replaces the plan's on an investment.
    const own = plan(1, {
      accounts: investment(10_000, { annualFee: 0 }),
      assumptions: rates({ investmentFee: 0.012 }),
    })
    expect(closing(own)).toEqual([0, 1_000_000])
  })
})

describe('spending and shortfalls', () => {
  // Investments first, cash would keep $500 and $400 would stay invested.
  it('Cash is spent before investments', () => {
    const accounts = [account('a', 'investment', 1_000), account('cash', 'cash', 500)]

    expect(closing(plan(1, { accounts, expenses: [monthlyExpense(600)] }))).toEqual([90_000, 0])
  })

  // Newest first, A would keep $700 and B nothing.
  it('Other accounts are drawn in the order they were created', () => {
    const accounts = [
      account('cash', 'cash', 500),
      account('a', 'investment', 1_000),
      account('b', 'investment', 1_000),
    ]

    expect(closing(plan(1, { accounts, expenses: [monthlyExpense(1_800)] }))).toEqual([0, 0, 70_000])

    const cash = [account('first', 'cash', 500), account('second', 'cash', 500)]
    expect(closing(plan(1, { accounts: cash, expenses: [monthlyExpense(600)] }))).toEqual([0, 40_000])
  })

  // Drawn like the others, the 529 would be empty and the brokerage would keep $1,000.
  it('A 529 is never spent', () => {
    const accounts = [
      account('cash', 'cash', 500),
      account('school', 'plan529', 1_000),
      account('b', 'brokerage', 1_000),
    ]

    expect(closing(plan(1, { accounts, expenses: [monthlyExpense(800)] }))).toEqual([0, 100_000, 70_000])

    // With nothing else left, the rest is short although the 529 could cover it.
    const short = project(plan(1, { accounts, expenses: [monthlyExpense(1_800)] }))
    expect(short.months[0]!.shortfallCents).toBe(30_000)
    expect(short.months[0]!.closingCents).toEqual([0, 100_000, 0])
  })

  // Last first, the $300 shortfall would fall on rent.
  it('Expenses are paid in the order of the list', () => {
    const expenses = ['rent', 'travel'].map((id): Expense => expense({ id, amountCents: 50_000 }))
    const projection = project(plan(1, { accounts: [account('cash', 'cash', 700)], expenses }))

    expect(projection.shortfalls).toEqual([{ month: 2027 * 12, kind: 'expense', sourceId: 'travel', cents: 30_000 }])
  })

  // Carried forward, February would pay the $400 and close at $600.
  it('A shortfall is recorded and never carried forward', () => {
    const projection = project(
      plan(2, {
        incomes: [income(once('2027-02', 100_000))],
        expenses: [expense(once('2027-01', 40_000))],
      }),
    )

    expect(projection.shortfalls).toEqual([{ month: 2027 * 12, kind: 'expense', sourceId: 'spending', cents: 40_000 }])
    expect(projection.months.map((m) => m.closingCents[0])).toEqual([0, 100_000])
  })
})

describe('savings', () => {
  const salary = () => monthly({ amountCents: 500_000 })
  const accounts = (dollars = 0) => [account('cash', 'cash', dollars), account('a', '401k', 0)]
  const match = { rate: 0.5, upToShare: 0.06 }

  // Saved after spending, nothing would be left to save.
  it('Paycheck savings come before spending', () => {
    const [month] = project(
      plan(1, {
        accounts: accounts(1_000),
        incomes: [salary()],
        expenses: [monthlyExpense(5_000)],
        contributions: [contribution('a')],
      }),
    ).months

    expect([month!.savedCents, month!.closingCents]).toEqual([50_000, [50_000, 50_000]])
  })

  // Kept up after retirement, June would still save from cash.
  it('Savings stop with their salary', () => {
    const { months } = project(
      plan(7, {
        members: [member('1967-06', 60)],
        accounts: accounts(10_000),
        incomes: [yearlySalary(60_000)],
        contributions: [contribution('a', { amount: fixed(500), match })],
      }),
    )

    expect(months.slice(4, 6).map((m) => [m.savedCents, m.matchCents])).toEqual([
      [50_000, 15_000],
      [0, 0],
    ])
  })

  // Counted as income too, the match would add $150 twice.
  it('The employer match is counted once', () => {
    const [month] = project(
      plan(1, { accounts: accounts(), incomes: [salary()], contributions: [contribution('a', { match })] }),
    ).months

    expect([month!.incomeCents, month!.matchCents, month!.netWorthCents]).toEqual([500_000, 15_000, 515_000])
  })

  // Counting its own account alone, the match would be $100.
  it('One match can count several accounts', () => {
    const [month] = project(
      plan(1, {
        accounts: [...accounts(), account('c', 'roth401k', 0)],
        incomes: [salary()],
        contributions: [
          contribution('a', { amount: percent(0.04), match }),
          contribution('c', { amount: percent(0.03) }),
        ],
      }),
    ).months

    expect(month!.matchCents).toBe(15_000)
  })
})

describe('money left over', () => {
  const salary = () => monthly({ amountCents: 50_000 })
  const fromRest = () => contribution('a', { from: 'leftover', incomeId: null, amount: fixed(500) })

  // Funded from savings, the IRA would get $500.
  it('Other savings use only what is left', () => {
    const [month] = project(
      plan(1, {
        accounts: [account('cash', 'cash', 0), account('a', 'traditionalIra', 0), account('b', 'brokerage', 50_000)],
        incomes: [salary()],
        expenses: [monthlyExpense(900)],
        contributions: [fromRest()],
      }),
    ).months

    expect([month!.savedCents, month!.closingCents]).toEqual([0, [0, 0, 4_960_000]])
  })

  // Saved first, the IRA would get $500 and cash would stay at $1,000.
  it('Money left over refills cash first', () => {
    const [month] = project(
      plan(1, {
        accounts: [account('cash', 'cash', 1_000), account('a', 'traditionalIra', 0)],
        incomes: [salary()],
        cashToKeep: { value: 200_000, source: 'entered' },
        contributions: [fromRest()],
      }),
    ).months

    expect([month!.savedCents, month!.refillCents, month!.closingCents]).toEqual([0, 50_000, [150_000, 0]])
  })

  // Invested before a choice is made, cash would be empty and the investment would hold $10,551.11.
  it('The rest goes where you choose', () => {
    const after = (leftover: PlanDoc['leftover']) =>
      closing(
        plan(1, {
          accounts: investment(10_000),
          incomes: [salary()],
          leftover,
          assumptions: rates({ investmentReturn: 0.06 }),
        }),
      )

    expect(after(null)).toEqual([50_000, 1_004_868])
    expect(after({ to: 'account', accountId: 'a' })).toEqual([0, 1_055_111])

    // With two cash accounts, the first one receives income and keeps the rest.
    const cash = [account('first', 'cash', 0), account('second', 'cash', 0)]
    expect(closing(plan(1, { accounts: cash, incomes: [salary()] }))).toEqual([50_000, 0])
  })
})

describe('what the results say about savings', () => {
  // Counted month by month, December would warn of $500.
  it('Paycheck savings that leave too little are warned about by the year', () => {
    const projection = project(
      plan(12, {
        accounts: [account('cash', 'cash', 10_000), account('a', '401k', 0)],
        incomes: [monthly({ amountCents: 500_000 })],
        expenses: [
          monthlyExpense(4_300),
          expense({ id: 'tax', amountCents: 240_000, frequency: 'yearly', payMonth: 12 }),
        ],
        contributions: [contribution('a')],
      }),
    )

    expect(paycheckWarning(projection, 'future')).toBeNull()
  })

  // Taken from the first year with money left, it would be 2027.
  it('Leftover money is asked about for one full year', () => {
    const projection = project(plan(1, { startMonth: '2027-07', members: [member('1935-01')], incomes: [monthly()] }))

    expect(leftOverYear(projection, 'future')!.year).toBe(2028)
  })
})

describe('loans', () => {
  // A monthly rate that compounds to 12% would charge $94.89.
  it('Interest on a loan is a twelfth of the yearly rate', () => {
    const [month] = project(plan(1, { loans: [loan({ paymentCents: 0 })] })).months

    expect([month!.interestCents, month!.owedCents]).toEqual([10_000, [1_010_000]])
  })

  // Spending first, the $200 would be short on the loan.
  it('Loan payments come before expenses', () => {
    const projection = project(
      plan(1, {
        accounts: [account('cash', 'cash', 500)],
        expenses: [monthlyExpense(300)],
        loans: [loan({ annualRate: 0, paymentCents: 40_000 })],
      }),
    )

    expect(projection.shortfalls).toEqual([{ month: 2027 * 12, kind: 'expense', sourceId: 'spending', cents: 20_000 }])
  })

  // At the full $2,000 the sixth payment would take $1,688.83 too much.
  it('The last loan payment is what is still owed', () => {
    const { months } = project(plan(7, { accounts: [account('cash', 'cash', 20_000)], loans: [loan()] }))

    expect(months.slice(5).map((m) => [m.loanPaymentCents, m.owedCents[0]])).toEqual([
      [31_117, 0],
      [0, 0],
    ])
  })

  // Dropped like unpaid spending, the second month would owe $4.00.
  it('An unpaid loan payment stays owed', () => {
    const projection = project(
      plan(2, {
        accounts: [account('cash', 'cash', 300)],
        loans: [loan({ balanceCents: 40_000, paymentCents: 40_000 })],
      }),
    )

    expect(projection.months.map((m) => m.owedCents[0])).toEqual([10_400, 10_504])
  })

  // Counting four weeks to a month would give $900.00 a week.
  it('A lowered expense gives up twelve payments a year', () => {
    expect([
      lowerExpense(expense({ amountCents: 2_400_000, frequency: 'yearly' }), 40_000),
      lowerExpense(expense({ amountCents: 100_000, frequency: 'weekly' }), 40_000),
    ]).toEqual([1_920_000, 90_769])
  })
})

describe('property', () => {
  // Spent like an account, the home would cover the $1,000. At 3% / 12 it would gain $1,000.00.
  it('Property changes by its own yearly rate and is never spent', () => {
    const [month] = project(plan(1, { expenses: [monthlyExpense(1_000)], properties: [property()] })).months

    expect([month!.valueChangeCents, month!.propertyCents, month!.shortfallCents]).toEqual([
      98_651,
      [40_098_651],
      100_000,
    ])
  })
})

describe('rounding', () => {
  // Rounding halves to even would give 12 and -12.
  it('Halves round away from zero', () => {
    const growth = (monthlyReturn: number) =>
      project(plan(1, { accounts: investment(2) }), () => monthlyReturn).months[0]!.growthCents

    expect([growth(0.0625), growth(-0.0625)]).toEqual([13, -13])
  })

  // Kept in fractions of a cent, $1.00 would reach $1.05 in a year.
  it('Each posting is rounded to whole cents', () => {
    const { months } = project(plan(12, { accounts: investment(1) }), () => 0.004)

    expect(months[11]!.netWorthCents).toBe(100)
  })

  // Floating point gives 105,062.49999999999 cents, which rounds down.
  it('An exact half cent after whole years rounds up', () => {
    const incomes = [monthly({ growth: { kind: 'custom', rate: 0.025 } })]

    expect(incomeCents(plan(25, { incomes }))[24]).toBe(105_063)
  })
})

describe('restarting a plan', () => {
  // Raised by inflation, the salary would become 63,654.00.
  it('Restarting a plan raises amounts by their own rate', () => {
    const amount = (cents: number, id: string, rate?: number) =>
      expense({
        id,
        amountCents: cents,
        growth: rate === undefined ? { kind: 'planExpenseGrowth' } : { kind: 'custom', rate },
      })
    const input = plan(600, {
      incomes: [income({ amountCents: 6_000_000, growth: { kind: 'planSalaryGrowth' } })],
      expenses: [amount(200_000, 'rent'), amount(100_000, 'own', 0.04)],
      assumptions: {
        ...rates({ inflation: 0.03 }),
        salaryGrowth: { value: { follow: 'none', rate: 0.05 }, source: 'entered' },
      },
    })
    const month = 2029 * 12

    const restarted = restartPlan(input, { month, accounts: { cash: 0 }, properties: {}, loans: {} })!.plan

    expect(restarted.startMonth).toBe('2029-01')
    expect(restarted.incomes[0]!.amountCents).toBe(6_615_000)
    expect(restarted.expenses.map((item) => item.amountCents)).toEqual([212_180, 108_160])
  })
})

describe("today's and future dollars", () => {
  // Divided by the month's own index, the first balance would be $900.00.
  it('Flows divide by the index of their month and balances by the next', () => {
    const [first] = rollUpYears(inflating(), 'today')[0]!.months

    expect(Math.round(first!.spendingCents)).toBe(10_000)
    expect(Math.round(first!.netWorthCents)).toBe(89_109)

    // What is owed is read at the end too: 8,100.00 / 1.01.
    const accounts = [account('cash', 'cash', 2_000)]
    const assumptions = rates({ inflation: ONE_PERCENT_A_MONTH })
    const owing = project(plan(1, { accounts, loans: [loan()], assumptions }))
    expect(Math.round(rollUpYears(owing, 'today')[0]!.owedCents)).toBe(801_980)
  })

  // The year's total divided by the last month's index would be $394.10.
  it("A total in today's dollars adds converted months", () => {
    const projection = inflating()

    expect(rollUpYears(projection, 'future')[0]!.spendingCents).toBe(40_604)
    expect(Math.round(rollUpYears(projection, 'today')[0]!.spendingCents)).toBe(40_000)
  })

  // Rows of twelve months from the start would give a single row.
  it('Yearly rows are calendar years', () => {
    const projection = project(
      plan(4, {
        startMonth: '2027-11',
        members: [member('1933-03')],
        accounts: investment(10_000),
        expenses: [monthlyExpense(100)],
        assumptions: rates({ investmentReturn: ONE_PERCENT_A_MONTH, investmentFee: 0.012 }),
      }),
    )
    const rows = rollUpYears(projection, 'future')
    const [first, second] = projection.months

    expect(rows.map((row) => [row.year, row.monthCount])).toEqual([
      [2027, 2],
      [2028, 2],
    ])
    expect(rows[0]).toMatchObject({
      leftOverCents: -20_000,
      growthAfterFeesCents: first!.growthCents - first!.feeCents + second!.growthCents - second!.feeCents,
      cashCents: 0,
      investmentCents: second!.netWorthCents,
      netWorthCents: second!.netWorthCents,
    })

    // Left over takes off loan payments, and net worth counts property less what is owed.
    const owing = plan(1, {
      accounts: [account('cash', 'cash', 2_000)],
      loans: [loan()],
      properties: [property({ change: { kind: 'none' } })],
    })
    expect(rollUpYears(project(owing), 'future')[0]).toMatchObject({
      leftOverCents: -200_000,
      propertyCents: 40_000_000,
      owedCents: 810_000,
      netWorthCents: 39_190_000,
    })
  })
})

describe('the breakdown of a month or year', () => {
  const spending = (cents: number, growth: Expense['growth']) =>
    plan(4, {
      accounts: [account('cash', 'cash', 1_000)],
      expenses: [expense({ amountCents: cents, growth })],
      assumptions: rates({ inflation: ONE_PERCENT_A_MONTH }),
    })
  const START_INDEX = 2027 * 12

  // Rounded month by month and then added, the line would be $5.92.
  it('Each line of a breakdown is rounded once', () => {
    const input = spending(150, { kind: 'none' })

    const view = breakdownView(input, { from: START_INDEX, to: START_INDEX + 3, mode: 'today' })!

    expect(view.netWorth.moneyOut).toEqual([{ label: 'Spending', cents: -591 }])
  })

  // Folded into the spending, the second month would spend $107.83.
  it('What a rounded breakdown leaves over is named', () => {
    const input = spending(10_000, { kind: 'planExpenseGrowth' })
    const second = { from: START_INDEX + 1, to: START_INDEX + 1 }

    const view = breakdownView(input, { ...second, mode: 'today' })!

    expect(view.netWorth.start.cents).toBe(89_109)
    expect(view.netWorth.moneyOut).toEqual([{ label: 'Spending', cents: -10_000 }])
    expect(view.netWorth.remainder).toEqual({ label: 'Inflation and rounding', cents: -783 })
    expect(view.netWorth.end.cents).toBe(78_326)
    expect(breakdownView(input, { ...second, mode: 'future' })!.netWorth.remainder).toBeNull()
  })
})

describe('limits', () => {
  // Unlimited, each of these plans would be accepted.
  it('Entered values are limited', () => {
    const base = plan(1)
    const refused = [
      { accounts: [account('cash', 'cash', 1_000_000_000_001)] },
      { accounts: [account('cash', 'cash', 0, { annualReturn: 0.51 })] },
      { accounts: [account('cash', 'cash', 0, { annualFee: 0.11 })] },
      { assumptions: rates({ inflation: 0.31 }) },
      { assumptions: rates({ inflation: -0.11 }) },
      { members: [member('1933-01', 65, 121)] },
    ]

    expect(refused.map((change) => planSchema.safeParse({ ...base, ...change }).success)).toEqual(
      refused.map(() => false),
    )
  })

  // Carried on in floating point, the balance would silently lose cents.
  it('Results that cannot be exact are refused', () => {
    const accounts = investment(1_000_000_000_000, { annualReturn: 0.5 })

    expect(simulatePlan(plan(600, { accounts }))).toEqual({ ok: false, reason: 'too-large' })

    const loans = [loan({ balanceCents: 100_000_000_000_000, annualRate: 0.5, paymentCents: 0 })]
    expect(simulatePlan(plan(600, { loans }))).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('assumptions', () => {
  it('The starting assumptions', () => {
    const byDefault = <T>(value: T) => ({ value, source: 'default' })
    const made = starter({})

    expect(DEFAULT_ASSUMPTIONS).toEqual({
      investmentReturn: byDefault(0.06),
      cashReturn: byDefault(0),
      inflation: byDefault(0.025),
      salaryGrowth: byDefault({ follow: 'inflation' }),
      expenseGrowth: byDefault({ follow: 'inflation' }),
      investmentFee: byDefault(0),
    })
    expect(made.assumptions).toEqual(DEFAULT_ASSUMPTIONS)
    expect(made.members[0]!.endAge).toEqual(byDefault(95))
    expect(((1.06 / 1.025 - 1) * 100).toFixed(1)).toBe('3.4')
  })

  // Kept at 95, a 100-year-old would have no months to project.
  it('Someone already past the default end age gets one more year', () => {
    const made = starter({ birthMonth: '1927-01' })

    expect(made.members[0]!.endAge.value).toBe(101)
    expect(project(made).months).toHaveLength(12)
  })
})

describe('for developers', () => {
  // With one constant return, both accounts would grow alike in every month.
  it('A return can differ by account and month', () => {
    const returns = [
      [0, 0],
      [0.1, -0.2],
    ]
    const { months } = project(
      plan(2, { accounts: investment(10_000) }),
      (accountIndex, monthIndex) => returns[accountIndex]![monthIndex]!,
    )

    expect(months.map((m) => m.closingCents[1])).toEqual([1_100_000, 880_000])
  })

  // Uncapped, the account would close at -$50.00.
  it('A loss never takes more than the balance', () => {
    expect(project(plan(1, { accounts: investment(100) }), () => -1.5).months[0]!.closingCents).toEqual([0, 0])
  })

  it('The summary level of detail records no entries', () => {
    const input = plan(1, { accounts: [account('cash', 'cash', 100)], expenses: [monthlyExpense(400)] })
    const full = simulatePlan(input)
    const summary = simulatePlan(input, { detail: 'summary' })
    if (!full.ok || !summary.ok) throw new Error('no result')

    expect(full.projection.entries).toHaveLength(1)
    expect(summary.projection.entries).toEqual([])
    expect(summary.projection.months).toEqual(full.projection.months)
    expect(summary.projection.shortfalls).toEqual(full.projection.shortfalls)
  })

  it('Engine version: 2', () => {
    expect([ENGINE_VERSION, project(plan(1, { startMonth: START })).engineVersion]).toEqual([2, 2])
  })
})
