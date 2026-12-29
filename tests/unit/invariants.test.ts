import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { toMonthIndex, toMonthKey } from '@/domain/months'
import { openingBalanceCents, planSchema, type DateRef, type PlanDoc } from '@/domain/plan'
import { simulatePlan, type MonthlyReturn, type Projection } from '@/engines/projection/simulate'
import { rollUpYears, summarizeProjection, type DollarMode } from '@/engines/projection/summary'

// The arbitraries below build plans through the schema, so every one is a plan the app could save.
// Rates, and how far before the plan an amount can start, are kept low enough that these plans never pass
// the largest exact number. Extreme plans are tested on their own below.

const RUNS = { numRuns: 200 }
const ME = 'me'
const MODES: DollarMode[] = ['today', 'future']

type Ref = { at: DateRef['at']; offset: number }

const ref = (usual: DateRef['at']): fc.Arbitrary<Ref> =>
  fc.record({
    at: fc.oneof(
      { weight: 4, arbitrary: fc.constant(usual) },
      {
        weight: 3,
        arbitrary: fc.constantFrom<DateRef['at']>('planStart', 'planEnd', 'month', 'age', 'retirement'),
      },
    ),
    offset: fc.integer({ min: -24, max: 240 }),
  })

const frequency = fc.constantFrom('monthly', 'yearly', 'weekly', 'biweekly', 'once')
const amountCents = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 2_000_000 }))
const rate = (min: number, max: number) => fc.double({ min, max, noNaN: true })
const maybe = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: null })

const growth = <K extends string>(kinds: K[]) =>
  fc.oneof(
    fc.record({ kind: fc.constantFrom(...kinds) }),
    fc.record({ kind: fc.constant('custom' as const), rate: rate(-0.1, 0.15) }),
  )

const incomeArb = fc.record({
  kind: fc.constantFrom('salary', 'other'),
  amountCents,
  frequency,
  growth: growth(['planSalaryGrowth', 'inflation', 'none']),
  start: ref('planStart'),
  end: ref('planEnd'),
})

const expenseArb = fc.record({
  amountCents,
  frequency,
  growth: growth(['planExpenseGrowth', 'none']),
  start: ref('planStart'),
  end: ref('planEnd'),
})

const accountArb = fc.record({
  type: fc.constantFrom('cash', 'investment'),
  openingCents: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 100_000_000 })),
  annualReturn: maybe(rate(-0.5, 0.2)),
  annualFee: maybe(rate(0, 0.1)),
})

const planGrowthArb = fc.oneof(
  fc.constant({ follow: 'inflation' }),
  fc.record({ follow: fc.constant('none'), rate: rate(-0.1, 0.1) }),
)

const partsArb = fc.record({
  startMonth: fc.integer({ min: 0, max: 11 }),
  age: fc.integer({ min: 20, max: 80 }),
  monthsSinceBirthday: fc.integer({ min: 0, max: 11 }),
  years: fc.integer({ min: 1, max: 30 }),
  yearsToRetirement: fc.integer({ min: -10, max: 30 }),
  cash: accountArb,
  cashPosition: fc.integer({ min: 0, max: 5 }),
  others: fc.array(accountArb, { maxLength: 5 }),
  incomes: fc.array(incomeArb, { maxLength: 4 }),
  expenses: fc.array(expenseArb, { maxLength: 8 }),
  investmentReturn: rate(-0.5, 0.2),
  cashReturn: rate(-0.5, 0.2),
  inflation: rate(-0.1, 0.1),
  salaryGrowth: planGrowthArb,
  expenseGrowth: planGrowthArb,
  investmentFee: rate(0, 0.1),
})

const entered = <T>(value: T) => ({ value, source: 'entered' as const })

const planArb: fc.Arbitrary<PlanDoc> = partsArb.map((parts) => {
  const start = toMonthIndex('2027-01') + parts.startMonth
  const born = start - parts.age * 12 - parts.monthsSinceBirthday

  const dateRef = ({ at, offset }: Ref) => {
    if (at === 'month') return { at, month: toMonthKey(start + offset) }
    if (at === 'age') return { at, memberId: ME, age: Math.min(120, Math.max(0, parts.age + Math.floor(offset / 12))) }
    if (at === 'retirement') return { at, memberId: ME }
    return { at }
  }

  const accounts = [...parts.others]
  accounts.splice(parts.cashPosition, 0, { ...parts.cash, type: 'cash' })

  return planSchema.parse({
    schemaVersion: 1,
    id: 'plan',
    revision: 1,
    startMonth: toMonthKey(start),
    members: [
      {
        id: ME,
        birthMonth: toMonthKey(born),
        retirementAge: Math.min(100, Math.max(16, parts.age + parts.yearsToRetirement)),
        endAge: entered(Math.min(120, parts.age + parts.years)),
      },
    ],
    accounts: accounts.map((item, index) => ({ ...item, id: `account-${index}`, ownerId: ME, name: 'Account' })),
    incomes: parts.incomes.map((item, index) => ({
      ...item,
      id: `income-${index}`,
      ownerId: ME,
      name: 'Income',
      start: dateRef(item.start),
      end: dateRef(item.end),
    })),
    expenses: parts.expenses.map((item, index) => ({
      ...item,
      id: `expense-${index}`,
      name: 'Expense',
      category: 'Other',
      start: dateRef(item.start),
      end: dateRef(item.end),
    })),
    assumptions: {
      investmentReturn: entered(parts.investmentReturn),
      cashReturn: entered(parts.cashReturn),
      inflation: entered(parts.inflation),
      salaryGrowth: entered(parts.salaryGrowth),
      expenseGrowth: entered(parts.expenseGrowth),
      investmentFee: entered(parts.investmentFee),
    },
  })
})

/** Returns that differ by account and month, including now and then a loss of more than everything. */
const returnsArb: fc.Arbitrary<MonthlyReturn> = fc
  .array(fc.oneof({ weight: 19, arbitrary: rate(-0.1, 0.02) }, { weight: 1, arbitrary: fc.constant(-1.5) }), {
    minLength: 1,
    maxLength: 30,
  })
  .map((table) => (account: number, month: number) => table[(account * 7 + month) % table.length]!)

function project(plan: PlanDoc, options?: Parameters<typeof simulatePlan>[1]): Projection {
  const outcome = simulatePlan(plan, options)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.projection
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

describe('money is conserved', () => {
  it('rebuilds every balance from the opening balances and the entries', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const balances = plan.accounts.map(openingBalanceCents)
        let read = 0

        for (const month of projection.months) {
          const before = sum(balances)
          const totals = { income: 0, expense: 0, growth: 0, fee: 0 }

          while (projection.entries[read]?.month === month.month) {
            const entry = projection.entries[read++]!
            expect(Number.isSafeInteger(entry.cents) && entry.cents > 0).toBe(true)
            if (typeof entry.from === 'number') {
              balances[entry.from]! -= entry.cents
              expect(balances[entry.from]).toBeGreaterThanOrEqual(0)
            }
            if (typeof entry.to === 'number') balances[entry.to]! += entry.cents
            totals[entry.kind] += entry.kind === 'growth' && entry.to === 'market' ? -entry.cents : entry.cents
          }

          const unfunded = sum(projection.shortfalls.filter((s) => s.month === month.month).map((s) => s.cents))
          expect(month.closingCents).toEqual(balances)
          expect(month.netWorthCents).toBe(sum(balances))
          expect([month.incomeCents, month.growthCents, month.feeCents]).toEqual([
            totals.income,
            totals.growth,
            totals.fee,
          ])
          expect(month.shortfallCents).toBe(unfunded)
          expect(month.spendingCents).toBe(totals.expense + unfunded)
          expect(sum(balances) - before).toBe(totals.income - totals.expense + totals.growth - totals.fee)
        }

        expect(read).toBe(projection.entries.length)
        expect(projection.firstShortfallMonth).toBe(projection.shortfalls[0]?.month ?? null)
      }),
      RUNS,
    )
  })

  // With enough cash nothing goes short, so what each expense is paid then is what it asks for.
  it('covers or records every cent that each expense asks for', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const rich = planSchema.parse({
          ...plan,
          accounts: plan.accounts.map((a) =>
            a.type === 'cash' ? { ...a, openingCents: 100_000_000_000_000, annualReturn: 0, annualFee: 0 } : a,
          ),
        })
        const perExpense = (projection: Projection) => {
          const totals = new Map<string, number>()
          const add = (month: number, id: string, cents: number) =>
            totals.set(`${month} ${id}`, (totals.get(`${month} ${id}`) ?? 0) + cents)
          for (const e of projection.entries) if (e.kind === 'expense') add(e.month, e.sourceId!, e.cents)
          for (const s of projection.shortfalls) add(s.month, s.expenseId, s.cents)
          return totals
        }
        const unlimited = project(rich)

        expect(unlimited.shortfalls).toEqual([])
        expect(perExpense(project(plan))).toEqual(perExpense(unlimited))
      }),
      RUNS,
    )
  })
})

describe('levels of detail', () => {
  it('gives the same months and shortfalls with or without entries, whatever the returns', async () => {
    await fc.assert(
      fc.property(planArb, returnsArb, (plan, monthlyReturn) => {
        const full = project(plan, { monthlyReturn, detail: 'full' })
        const summary = project(plan, { monthlyReturn, detail: 'summary' })

        expect(summary.entries).toEqual([])
        expect(summary.months).toEqual(full.months)
        expect(summary.shortfalls).toEqual(full.shortfalls)
        expect(summary.firstShortfallMonth).toBe(full.firstShortfallMonth)
      }),
      RUNS,
    )
  })
})

describe('yearly rows', () => {
  it('turns each month into one kind of dollars and adds the months of each calendar year', async () => {
    await fc.assert(
      fc.property(planArb, fc.constantFrom(...MODES), (plan, mode) => {
        const projection = project(plan)
        const rows = rollUpYears(projection, mode)
        const cashAccount = projection.accounts.map((a) => a.type === 'cash')

        const expected = projection.months.map((m) => {
          const flow = mode === 'today' ? m.flowIndex : 1
          const balance = mode === 'today' ? m.balanceIndex : 1
          return {
            month: m.month,
            incomeCents: m.incomeCents / flow,
            spendingCents: m.spendingCents / flow,
            leftOverCents: (m.incomeCents - m.spendingCents) / flow,
            shortfallCents: m.shortfallCents / flow,
            growthAfterFeesCents: (m.growthCents - m.feeCents) / balance,
            cashCents: sum(m.closingCents.filter((_, i) => cashAccount[i])) / balance,
            investmentCents: sum(m.closingCents.filter((_, i) => !cashAccount[i])) / balance,
            netWorthCents: m.netWorthCents / balance,
          }
        })
        expect(rows.flatMap((row) => row.months)).toEqual(expected)

        expect(new Set(rows.map((row) => row.year)).size).toBe(rows.length)
        for (const row of rows) {
          const first = row.months[0]!
          const last = row.months.at(-1)!
          expect(row.months.every((m) => Math.floor(m.month / 12) === row.year)).toBe(true)
          expect([row.firstMonth, row.monthCount]).toEqual([first.month, row.months.length])
          for (const key of [
            'incomeCents',
            'spendingCents',
            'leftOverCents',
            'shortfallCents',
            'growthAfterFeesCents',
          ] as const) {
            expect(row[key]).toBe(sum(row.months.map((m) => m[key])))
          }
          for (const key of ['cashCents', 'investmentCents', 'netWorthCents'] as const) {
            expect(row[key]).toBe(last[key])
          }
        }
      }),
      RUNS,
    )
  })

  it("reads the same in today's and future dollars at 0% inflation", async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(
          planSchema.parse({ ...plan, assumptions: { ...plan.assumptions, inflation: entered(0) } }),
        )

        expect(rollUpYears(projection, 'today')).toEqual(rollUpYears(projection, 'future'))
        expect(summarizeProjection(projection, 'today')).toEqual(summarizeProjection(projection, 'future'))
      }),
      RUNS,
    )
  })

  // Flows happen at the start of the month and balances are read at its end.
  it('starts with equal flows in both views and balances one month of inflation apart', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const today = rollUpYears(projection, 'today')[0]!.months[0]!
        const future = rollUpYears(projection, 'future')[0]!.months[0]!
        const oneMonth = (1 + plan.assumptions.inflation.value) ** (1 / 12)

        expect(today.incomeCents).toBe(future.incomeCents)
        expect(today.spendingCents).toBe(future.spendingCents)
        expect(today.netWorthCents).toBeCloseTo(future.netWorthCents / oneMonth, 4)
      }),
      RUNS,
    )
  })
})

describe('repeatability', () => {
  it('gives the same result every time, whatever ran in between, and changes no plan', async () => {
    await fc.assert(
      fc.property(planArb, planArb, (one, two) => {
        const before = structuredClone(one)
        deepFreeze(one)
        deepFreeze(two)

        const first = project(one)
        const other = project(two)

        expect(project(one)).toEqual(first)
        expect(project(two)).toEqual(other)
        expect(one).toEqual(before)
      }),
      RUNS,
    )
  })

  it('does not depend on the order in which amounts were edited', async () => {
    await fc.assert(
      fc.property(planArb, fc.array(fc.nat(2_000_000), { minLength: 1, maxLength: 8 }), (plan, amounts) => {
        const items = [...plan.accounts, ...plan.incomes, ...plan.expenses]
        const edits = amounts.map((cents, index) => ({ id: items[index % items.length]!.id, cents }))
        const last = [...new Map(edits.map((edit) => [edit.id, edit])).values()]
        const apply = (order: typeof last) =>
          order.reduce((current, { id, cents }) => {
            const change = <T extends { id: string }>(list: T[], field: keyof T) =>
              list.map((item) => (item.id === id ? { ...item, [field]: cents } : item))
            return {
              ...current,
              accounts: change(current.accounts, 'openingCents'),
              incomes: change(current.incomes, 'amountCents'),
              expenses: change(current.expenses, 'amountCents'),
            }
          }, plan)

        expect(project(apply([...last].reverse()))).toEqual(project(apply(last)))
      }),
      RUNS,
    )
  })
})

const TRILLION = 100_000_000_000_000

const extremeRef = fc.constantFrom<DateRef>(
  { at: 'planStart' },
  { at: 'planEnd' },
  { at: 'month', month: '0000-01' },
  { at: 'month', month: '9999-12' },
  { at: 'age', memberId: ME, age: 0 },
  { at: 'age', memberId: ME, age: 120 },
  { at: 'retirement', memberId: ME },
)

const extremeItem = {
  amountCents: fc.constantFrom(0, 1, TRILLION),
  frequency,
  start: extremeRef,
  end: extremeRef,
}

const extremeGrowth = fc.constantFrom(-0.1, 0, 0.3).map((value) => ({ kind: 'custom' as const, rate: value }))

const extremePlanArb = fc
  .record({
    age: fc.constantFrom(0, 30, 100),
    endAge: fc.constantFrom(101, 120),
    openingCents: fc.constantFrom(0, 1, TRILLION),
    annualReturn: fc.constantFrom(-0.5, 0, 0.5),
    annualFee: fc.constantFrom(0, 0.1),
    inflation: fc.constantFrom(-0.1, 0, 0.3),
    incomes: fc.array(fc.record({ ...extremeItem, growth: extremeGrowth }), { maxLength: 4 }),
    expenses: fc.array(fc.record({ ...extremeItem, growth: extremeGrowth }), { maxLength: 8 }),
    follow: fc.boolean(),
  })
  .map((parts) => {
    const items = <T extends { growth: unknown }>(list: T[], name: string, follow: string) =>
      list.map((item, index) => ({
        ...item,
        id: `${name}-${index}`,
        name,
        growth: parts.follow ? { kind: follow } : item.growth,
      }))
    return planSchema.parse({
      schemaVersion: 1,
      id: 'plan',
      revision: 1,
      startMonth: '2027-01',
      members: [
        { id: ME, birthMonth: toMonthKey((2027 - parts.age) * 12), retirementAge: 65, endAge: entered(parts.endAge) },
      ],
      accounts: (['cash', 'investment'] as const).map((type) => ({
        id: type,
        ownerId: ME,
        type,
        name: type,
        openingCents: parts.openingCents,
        annualReturn: parts.annualReturn,
        annualFee: parts.annualFee,
      })),
      incomes: items(parts.incomes, 'income', 'inflation').map((item) => ({ ...item, ownerId: ME, kind: 'other' })),
      expenses: items(parts.expenses, 'expense', 'planExpenseGrowth').map((item) => ({ ...item, category: 'Other' })),
      assumptions: {
        investmentReturn: entered(0),
        cashReturn: entered(0),
        inflation: entered(parts.inflation),
        salaryGrowth: entered({ follow: 'inflation' }),
        expenseGrowth: entered({ follow: 'inflation' }),
        investmentFee: entered(0),
      },
    })
  })

const numbersIn = (value: unknown): number[] => {
  if (typeof value === 'number') return [value]
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap(numbersIn)
}

describe('extreme plans', () => {
  it('gives a result or says the numbers are too large, never an error or a value that is not a number', async () => {
    const outcomes = new Set<boolean>()

    await fc.assert(
      fc.property(extremePlanArb, (plan) => {
        const outcome = simulatePlan(plan)
        outcomes.add(outcome.ok)
        if (!outcome.ok) {
          expect(outcome.reason).toBe('too-large')
          return
        }

        const results = MODES.flatMap((mode) => [
          rollUpYears(outcome.projection, mode),
          summarizeProjection(outcome.projection, mode),
        ])
        expect([...numbersIn(results), ...numbersIn(outcome.projection.months)].every(Number.isFinite)).toBe(true)
      }),
      RUNS,
    )

    expect(outcomes).toEqual(new Set([true, false]))
  }, 60_000)

  // Extreme values are only safe because the schema bounds them, so the bounds are checked too.
  it('refuses plans outside the bounds', async () => {
    const [plan] = (await fc.sample(planArb, { numRuns: 1, seed: 1 })) as [PlanDoc]
    const member = plan.members[0]!
    const cash = plan.accounts[0]!
    const bad: unknown[] = [
      { ...plan, startMonth: '2027-13' },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: TRILLION + 1 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: -1 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: 0.5 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', annualReturn: 0.51 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', annualFee: 0.11 }] },
      { ...plan, accounts: [{ ...cash, type: 'loan' }] },
      { ...plan, accounts: [{ ...cash, type: 'investment' }] },
      { ...plan, members: [{ ...member, endAge: entered(121) }] },
      { ...plan, members: [{ ...member, birthMonth: '2030-01' }] },
      { ...plan, assumptions: { ...plan.assumptions, inflation: entered(0.31) } },
      { ...plan, assumptions: { ...plan.assumptions, inflation: entered(Number.NaN) } },
    ]

    expect(planSchema.safeParse(plan).success).toBe(true)
    expect(bad.map((item) => planSchema.safeParse(item).success)).toEqual(bad.map(() => false))
  })
})
