import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { paidAtOnce } from '@/domain/planRules'
import { toMonthIndex, toMonthKey } from '@/domain/months'
import {
  MAX_CENTS,
  openingBalanceCents,
  planSchema,
  type Contribution,
  type DateRef,
  type Expense,
  type Income,
  type PlanDoc,
} from '@/domain/plan'
import { endAgeToAsk, restartPlan, type RestartValues } from '@/domain/restart'
import { compilePlan } from '@/engines/projection/compile'
import { amountDue, type CompiledItem } from '@/engines/projection/rates'
import {
  START,
  account,
  contribution,
  entered,
  expense,
  fixed,
  from,
  income,
  loan,
  member,
  plan,
  project,
  property,
  rates,
} from './plans'

const START_MONTH = toMonthIndex(START)

/** Every balance, value and payment as the plan holds it, so that only the month moves. */
function asStored(input: PlanDoc, months: number, change: Partial<RestartValues> = {}): RestartValues {
  return {
    month: START_MONTH + months,
    accounts: Object.fromEntries(input.accounts.map((item) => [item.id, openingBalanceCents(item)])),
    properties: Object.fromEntries(input.properties.map((item) => [item.id, item.valueCents])),
    loans: Object.fromEntries(
      input.loans.map(({ id, balanceCents, paymentCents }) => [id, { balanceCents, paymentCents }]),
    ),
    ...change,
  }
}

function restart(input: PlanDoc, months: number, change: Partial<RestartValues> = {}) {
  const result = restartPlan(input, asStored(input, months, change))
  expect(result).not.toBeNull()
  planSchema.parse(result!.plan)
  return result!
}

const changeOf = (result: ReturnType<typeof restart>, id: string) => result.changes.find((change) => change.id === id)!

// 45 years old at the start, with 50 years to go.
const base = (change: Partial<PlanDoc> = {}) => plan(600, change)

const atThreePercent = (change: Partial<PlanDoc> = {}) => base({ assumptions: rates({ inflation: 0.03 }), ...change })

const monthly = (dollars: number, change: Partial<Expense> = {}) =>
  expense({ amountCents: dollars * 100, growth: { kind: 'planExpenseGrowth' }, ...change })

const amounts = (result: ReturnType<typeof restart>) => result.plan.expenses.map((item) => item.amountCents)

describe('amounts counted from the plan start', () => {
  it('raises $2,000 a month at 3% inflation to 2,121.80 after 24 months and 2,034.78 after 7', () => {
    const input = atThreePercent({ expenses: [monthly(2_000)] })

    expect(amounts(restart(input, 24))).toEqual([212_180])
    expect(amounts(restart(input, 7))).toEqual([203_478])
    expect(changeOf(restart(input, 24), 'spending')).toEqual({
      id: 'spending',
      kind: 'expense',
      before: 200_000,
      after: 212_180,
      reason: 'inflation',
      rate: 0.03,
      past: false,
    })
  })

  it('raises a salary by the salary growth of the plan, not by inflation', () => {
    const assumptions = {
      ...rates({ inflation: 0.03 }),
      salaryGrowth: entered({ follow: 'none' as const, rate: 0.05 }),
    }
    const salary = income({ amountCents: 6_000_000, growth: { kind: 'planSalaryGrowth' } })

    const result = restart(base({ assumptions, incomes: [salary] }), 24)

    expect(result.plan.incomes[0]!.amountCents).toBe(6_615_000)
    expect(changeOf(result, 'salary')).toMatchObject({ reason: 'salaryGrowth', rate: 0.05 })
  })

  it('names the expense growth of the plan when it has a rate of its own', () => {
    const assumptions = {
      ...rates({ inflation: 0.03 }),
      expenseGrowth: entered({ follow: 'none' as const, rate: 0.01 }),
    }

    const result = restart(base({ assumptions, expenses: [monthly(100)] }), 12)

    expect(changeOf(result, 'spending')).toMatchObject({ after: 10_100, reason: 'expenseGrowth', rate: 0.01 })
  })

  it('raises an income that follows inflation, also one that starts later', () => {
    const later = income({ amountCents: 100_000, growth: { kind: 'inflation' }, start: from('2035-01') })

    const result = restart(atThreePercent({ incomes: [later] }), 12)

    expect(result.plan.incomes[0]!.amountCents).toBe(103_000)
    expect(changeOf(result, 'salary')).toMatchObject({ reason: 'inflation' })
  })

  it('raises an own rate from the plan start, and leaves one from a chosen month', () => {
    const own = { kind: 'custom' as const, rate: 0.04 }
    const input = atThreePercent({
      expenses: [monthly(1_000, { growth: own }), monthly(1_000, { id: 'later', growth: own, start: from('2030-01') })],
    })

    const result = restart(input, 24)

    expect(amounts(result)).toEqual([108_160, 100_000])
    expect(changeOf(result, 'spending')).toMatchObject({ reason: 'own', rate: 0.04 })
    expect(changeOf(result, 'later')).toMatchObject({ before: 100_000, after: 100_000, reason: 'own', rate: 0 })
  })

  it('leaves $500 a month that stays the same', () => {
    const result = restart(atThreePercent({ expenses: [monthly(500, { growth: { kind: 'none' } })] }), 24)

    expect(amounts(result)).toEqual([50_000])
    expect(changeOf(result, 'spending')).toMatchObject({ reason: 'none', past: false })
  })

  it('raises a one-time $10,000 at a future month to 10,609.00 after 24 months', () => {
    const roof = monthly(10_000, { frequency: 'once', start: from('2031-06') })

    const result = restart(atThreePercent({ expenses: [roof] }), 24)

    expect(amounts(result)).toEqual([1_060_900])
    expect(result.plan.expenses[0]!.start).toEqual(from('2031-06'))
  })

  it('keeps a one-time amount at the plan start in the old start month, and does not count it again', () => {
    const paid = monthly(10_000, { frequency: 'once' })
    const input = atThreePercent({ accounts: [account('cash', 'cash', 50_000)], expenses: [paid] })

    const result = restart(input, 24)

    expect(result.plan.expenses[0]).toMatchObject({ amountCents: 1_000_000, start: from(START) })
    expect(changeOf(result, 'spending')).toMatchObject({ past: true })
    expect(project(result.plan).months.every((month) => month.spendingCents === 0)).toBe(true)
  })

  it('never passes the largest amount a plan holds', () => {
    const huge = monthly(1, { amountCents: MAX_CENTS })

    expect(amounts(restart(atThreePercent({ expenses: [huge] }), 24))).toEqual([MAX_CENTS])
  })
})

describe('savings and cash to keep', () => {
  const savers = (saving: Contribution[], change: Partial<PlanDoc> = {}) =>
    atThreePercent({
      accounts: [
        account('cash', 'cash', 10_000),
        account('work', '401k', 0),
        account('broker', 'brokerage', 0),
        account('roth', 'rothIra', 0),
      ],
      incomes: [income({ amountCents: 6_000_000 })],
      contributions: saving,
      ...change,
    })

  const following = fixed(500, 'monthly', { kind: 'inflation' })

  it('raises a set saving that follows inflation to 515.00 after 12 months, and leaves a share and a match', () => {
    const match = { rate: 0.5, upToShare: 0.06 }
    const input = savers([
      contribution('broker', { from: 'leftover', incomeId: null, amount: following }),
      contribution('work', { match }),
    ])

    const result = restart(input, 12)

    expect(result.plan.contributions).toEqual([
      { ...input.contributions[0], amount: { ...following, cents: 51_500 } },
      input.contributions[1],
    ])
    expect(changeOf(result, 'save-broker')).toMatchObject({ kind: 'contribution', reason: 'inflation' })
    expect(result.changes.some(({ id }) => id === 'save-work')).toBe(false)
  })

  it('raises a set saving from pay by its own rate, and leaves one that stays the same', () => {
    const input = savers([
      contribution('work', { amount: fixed(500, 'monthly', { kind: 'custom', rate: 0.04 }) }),
      contribution('broker', { amount: fixed(500) }),
    ])

    const result = restart(input, 24)

    expect(result.plan.contributions.map((item) => item.amount)).toMatchObject([{ cents: 54_080 }, { cents: 50_000 }])
    expect(changeOf(result, 'save-work')).toMatchObject({ reason: 'own', rate: 0.04 })
    expect(changeOf(result, 'save-broker')).toMatchObject({ reason: 'none', rate: 0 })
  })

  it('leaves a saving whose income was deleted or has ended', () => {
    const input = savers(
      [
        contribution('broker', { incomeId: 'gone', amount: following }),
        contribution('roth', { incomeId: 'job', amount: following }),
      ],
      { incomes: [income({ id: 'job', end: from('2027-06') })] },
    )

    const result = restart(input, 12)

    expect(result.plan.contributions).toEqual(input.contributions)
    expect(changeOf(result, 'save-broker')).toMatchObject({ rate: 0, past: false })
    expect(changeOf(result, 'save-roth')).toMatchObject({ rate: 0, past: true })
  })

  it('raises the amount to keep in cash by inflation with its mark, whatever the new balance', () => {
    const input = savers([])

    const result = restart(input, 12, { accounts: { cash: 100, work: 0, broker: 0, roth: 0 } })

    expect(result.plan.cashToKeep).toEqual({ value: 1_030_000, source: 'default' })
    expect(changeOf(result, 'cashToKeep')).toMatchObject({
      before: 1_000_000,
      after: 1_030_000,
      reason: 'inflation',
    })
  })
})

describe('what a restart takes and what it leaves', () => {
  it('takes the entered balances, values and payment and the new month, and keeps every rate and rule', () => {
    const input = atThreePercent({
      accounts: [account('cash', 'cash', 1_000), account('a', 'brokerage', 2_000, { annualReturn: 0.07 })],
      loans: [loan({ balanceMonth: START })],
      properties: [property()],
      leftover: { to: 'account', accountId: 'a' },
    })

    const result = restart(input, 24, {
      accounts: { cash: 111, a: 222 },
      properties: { home: 333 },
      loans: { loan: { balanceCents: 444, paymentCents: 555 } },
    })

    const balanceMonth = '2029-01'
    expect(result.plan.startMonth).toBe(balanceMonth)
    expect(result.plan.accounts).toEqual([
      { ...input.accounts[0], openingCents: 111, balanceMonth },
      { ...input.accounts[1], openingCents: 222, balanceMonth },
    ])
    expect(result.plan.properties).toEqual([{ ...input.properties[0], valueCents: 333, balanceMonth }])
    expect(result.plan.loans).toEqual([{ ...input.loans[0], balanceCents: 444, paymentCents: 555, balanceMonth }])
    expect(result.plan.leftover).toEqual(input.leftover)
    expect(result.plan.assumptions).toEqual(input.assumptions)
  })

  it('keeps items that have ended as they are', () => {
    const input = atThreePercent({
      members: [member('1967-06', 60)],
      incomes: [income({ growth: { kind: 'inflation' }, end: { at: 'retirement', memberId: 'me' } })],
      expenses: [
        monthly(100, { end: from('2028-01') }),
        monthly(100, { id: 'trip', frequency: 'once', start: from('2028-12') }),
      ],
    })

    const result = restart(input, 24)

    expect(result.plan.incomes).toEqual(input.incomes)
    expect(result.plan.expenses).toEqual(input.expenses)
    expect(result.changes.filter((change) => change.past).map(({ id }) => id)).toEqual(['salary', 'spending', 'trip'])
  })

  const aged = (source: 'default' | 'entered', endAge: number) =>
    base({ members: [{ ...member('1932-01'), endAge: { value: endAge, source } }] })

  it('works out a default end age again', () => {
    const result = restart(aged('default', 96), 12)

    expect(result.plan.members[0]!.endAge).toEqual({ value: 97, source: 'default' })
    expect(changeOf(result, 'me')).toMatchObject({ kind: 'endAge', before: 96, after: 97 })
    expect(endAgeToAsk(aged('default', 96), START_MONTH + 12)).toBeNull()
  })

  it('keeps an entered end age, or takes the new one given', () => {
    const input = aged('entered', 100)

    expect(restart(input, 12).plan.members[0]!.endAge).toEqual({ value: 100, source: 'entered' })
    expect(restart(input, 12).changes.some(({ kind }) => kind === 'endAge')).toBe(false)
    expect(restart(input, 12, { endAge: 105 }).plan.members[0]!.endAge).toEqual({ value: 105, source: 'entered' })
  })

  it('asks for a higher end age once the entered one is reached', () => {
    const input = aged('entered', 96)
    const month = START_MONTH + 12

    expect(endAgeToAsk(input, month)).toBe(96)
    expect(restartPlan(input, asStored(input, 12))).toBeNull()
    expect(restartPlan(input, asStored(input, 12, { endAge: 96 }))).toBeNull()
    expect(restartPlan(input, asStored(input, 12, { endAge: 121 }))).toBeNull()
    expect(restart(input, 12, { endAge: 97 }).plan.members[0]!.endAge.value).toBe(97)
  })

  it('refuses the same or an earlier month, and a value that is missing', () => {
    const input = base({ loans: [loan()], properties: [property()] })

    expect(restartPlan(input, asStored(input, 0))).toBeNull()
    expect(restartPlan(input, asStored(input, -1))).toBeNull()
    expect(restartPlan(input, asStored(input, 1, { accounts: {} }))).toBeNull()
    expect(restartPlan(input, asStored(input, 1, { loans: {} }))).toBeNull()
    expect(restartPlan(input, asStored(input, 1, { properties: {} }))).toBeNull()
    expect(restartPlan(input, asStored(input, 1))).not.toBeNull()
  })
})

/** The plan restarted `months` in with exactly what the projection holds by then. */
function asProjected(input: PlanDoc, months: number): RestartValues {
  const { closingCents, owedCents, propertyCents } = project(input).months[months - 1]!
  return {
    month: toMonthIndex(input.startMonth) + months,
    accounts: Object.fromEntries(input.accounts.map((item, index) => [item.id, closingCents[index]!])),
    properties: Object.fromEntries(input.properties.map((item, index) => [item.id, propertyCents[index]!])),
    loans: Object.fromEntries(
      input.loans.map((item, index) => [item.id, { balanceCents: owedCents[index]!, paymentCents: item.paymentCents }]),
    ),
  }
}

it('leaves the later projection the same, apart from cents of rounding', () => {
  const input = plan(120, {
    accounts: [account('cash', 'cash', 20_000), account('a', 'brokerage', 50_000)],
    incomes: [income({ amountCents: 9_000_000, growth: { kind: 'planSalaryGrowth' } })],
    expenses: [monthly(4_000)],
    contributions: [
      contribution('a', { from: 'leftover', incomeId: null, amount: fixed(500, 'monthly', { kind: 'inflation' }) }),
    ],
    loans: [loan({ balanceCents: 20_000_000, annualRate: 0.06, paymentCents: 150_000 })],
    properties: [property()],
    assumptions: rates({ inflation: 0.03, investmentReturn: 0.06 }),
  })

  const later = project(restartPlan(input, asProjected(input, 30))!.plan).months
  const before = project(input).months.slice(30)

  expect(later.map((month) => month.month)).toEqual(before.map((month) => month.month))
  const apart = later.map((month, index) => Math.abs(month.netWorthCents - before[index]!.netWorthCents))
  // A rounded cent a month, grown at 6% over the months left.
  expect(Math.max(...apart)).toBeLessThan(500)
})

const rate = (min: number, max: number) => fc.integer({ min: min * 1000, max: max * 1000 }).map((value) => value / 1000)
const amountCents = fc.oneof(fc.constant(0), fc.integer({ min: 100_000, max: 2_000_000 }))
const frequency = fc.constantFrom('monthly', 'yearly', 'weekly', 'biweekly', 'once')
const payMonth = fc.option(fc.integer({ min: 1, max: 12 }), { nil: null })

const dateRef = (usual: DateRef['at']): fc.Arbitrary<DateRef> =>
  fc
    .record({
      at: fc.oneof(
        { weight: 3, arbitrary: fc.constant(usual) },
        { weight: 2, arbitrary: fc.constantFrom<DateRef['at']>('planStart', 'planEnd', 'month', 'age', 'retirement') },
      ),
      offset: fc.integer({ min: -24, max: 300 }),
    })
    .map(({ at, offset }) => {
      if (at === 'month') return from(toMonthKey(START_MONTH + offset))
      if (at === 'age') return { at, memberId: 'me', age: 45 + Math.floor(offset / 12) }
      return at === 'retirement' ? { at, memberId: 'me' } : { at }
    })

const growth = <K extends string>(kinds: K[]) =>
  fc.oneof(
    fc.record({ kind: fc.constantFrom(...kinds) }),
    fc.record({ kind: fc.constant('custom' as const), rate: rate(-0.1, 0.3) }),
  )

const incomeArb = fc.record({
  amountCents,
  frequency,
  growth: growth(['planSalaryGrowth', 'inflation', 'none'] as const),
  start: dateRef('planStart'),
  end: dateRef('retirement'),
  payMonth,
})

const expenseArb = fc.record({
  amountCents,
  frequency,
  growth: growth(['planExpenseGrowth', 'none'] as const),
  start: dateRef('planStart'),
  end: dateRef('planEnd'),
  payMonth,
})

const savingArb = fc.record({
  from: fc.constantFrom('paycheck' as const, 'leftover' as const),
  income: fc.option(fc.nat(2), { nil: null }),
  cents: amountCents,
  frequency: fc.constantFrom('monthly' as const, 'yearly' as const, 'weekly' as const, 'biweekly' as const),
  growth: growth(['inflation', 'none'] as const),
})

const planGrowthArb = fc.oneof(
  fc.constant({ follow: 'inflation' as const }),
  rate(-0.1, 0.3).map((value) => ({ follow: 'none' as const, rate: value })),
)

const planArb = fc
  .record({
    retirementAge: fc.integer({ min: 40, max: 80 }),
    incomes: fc.array(incomeArb, { maxLength: 3 }),
    expenses: fc.array(expenseArb, { maxLength: 4 }),
    savings: fc.array(savingArb, { maxLength: 2 }),
    inflation: rate(-0.02, 0.1),
    salaryGrowth: planGrowthArb,
    expenseGrowth: planGrowthArb,
  })
  .map(({ retirementAge, incomes, expenses, savings, inflation, salaryGrowth, expenseGrowth }) => {
    const incomeList: Income[] = incomes.map((item, index) =>
      income({ ...item, id: `in-${index}`, payMonth: item.frequency === 'yearly' ? item.payMonth : null }),
    )
    const expenseList: Expense[] = expenses.map((item, index) =>
      expense({ ...item, id: `out-${index}`, payMonth: item.frequency === 'yearly' ? item.payMonth : null }),
    )
    const contributions = savings.map((saving, index) => {
      // Past the end of the list, the saving names an income that was deleted.
      const incomeId =
        saving.income === null && saving.from === 'leftover' ? null : (incomeList[saving.income ?? 0]?.id ?? 'gone')
      return contribution(['work', 'broker'][index]!, {
        from: saving.from,
        incomeId,
        amount: { kind: 'amount', cents: saving.cents, frequency: saving.frequency, growth: saving.growth },
      })
    })
    return plan(600, {
      members: [member(toMonthKey(START_MONTH - 45 * 12), retirementAge)],
      accounts: [account('cash', 'cash', 5_000), account('work', '401k', 0), account('broker', 'brokerage', 0)],
      incomes: incomeList,
      expenses: expenseList,
      contributions,
      assumptions: {
        ...rates({ inflation }),
        salaryGrowth: entered(salaryGrowth),
        expenseGrowth: entered(expenseGrowth),
      },
    })
  })

/** Every income, expense and set saving as the engine reads it, by id. */
function schedules(input: PlanDoc): [string, CompiledItem][] {
  const { incomes, expenses, paycheckSavings, leftoverSavings } = compilePlan(input)
  const savings = [...paycheckSavings, ...leftoverSavings].flatMap(({ amount }) =>
    amount.kind === 'amount' ? [amount.schedule] : [],
  )
  return [...incomes, ...expenses, ...savings].map((item) => [item.id, item])
}

it('changes no later amount by more than cents of rounding, in random plans', async () => {
  await fc.assert(
    fc.property(planArb, fc.integer({ min: 1, max: 240 }), (input, months) => {
      const result = restartPlan(input, asProjected(input, months))!
      const restarted = planSchema.parse(result.plan)
      const month = START_MONTH + months
      const before = schedules(input)
      const after = new Map(schedules(restarted))
      // Half a cent of a weekly amount is 26 cents where a year of it is saved at once.
      const paidAtOnceIds = new Set(input.incomes.filter(paidAtOnce).map(({ id }) => id))
      const atOnce = new Set(
        input.contributions
          .filter((saving) => saving.from === 'paycheck' && paidAtOnceIds.has(saving.incomeId!))
          .map(({ id }) => id),
      )

      expect([...after.keys()]).toEqual(before.map(([id]) => id))
      for (const [id, item] of before) {
        for (let at = month; at < compilePlan(input).endMonth; at++) {
          const was = amountDue(item, at)
          const now = amountDue(after.get(id)!, at)
          const cents = atOnce.has(id) ? 27 : 5
          const tolerance = Math.max(cents, cents * (1 + item.growthRate) ** ((at - START_MONTH) / 12))
          expect(Math.abs(now - was), `${id} in ${toMonthKey(at)}`).toBeLessThanOrEqual(tolerance)
          expect(now > 0, `${id} in ${toMonthKey(at)}`).toBe(was > 0)
        }
      }
    }),
    { numRuns: 200 },
  )
}, 60_000)
