import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ACCOUNT_TYPE_IDS, accountType, isCash } from '@/domain/accountTypes'
import { growCents, shareCents } from '@/domain/money'
import { toMonthIndex, toMonthKey } from '@/domain/months'
import { openingBalanceCents, planSchema, type DateRef, type PlanDoc } from '@/domain/plan'
import type { LedgerEntry } from '@/engines/projection/ledger'
import { simulatePlan, type MonthlyReturn, type Projection } from '@/engines/projection/simulate'
import { rollUpYears, summarizeProjection, type DollarMode } from '@/engines/projection/summary'
import { entered, ME, monthlyExpense, rates } from './plans'

// The arbitraries below build plans through the schema, so every one is a plan the app could save.
// Rates, and how far before the plan an amount can start, are kept low enough that these plans never pass
// the largest exact number. Extreme plans are tested on their own below.

const RUNS = { numRuns: 200 }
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
/** Shares and match rates, evenly spread. Doubles drawn from a range are mostly next to zero. */
const thousandths = (max: number) => fc.integer({ min: 0, max: max * 1000 }).map((value) => value / 1000)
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
  payMonth: maybe(fc.integer({ min: 1, max: 12 })),
})

const expenseArb = fc.record({
  amountCents,
  frequency,
  growth: growth(['planExpenseGrowth', 'none']),
  start: ref('planStart'),
  end: ref('planEnd'),
  payMonth: maybe(fc.integer({ min: 1, max: 12 })),
})

const accountArb = fc.record({
  // Retirement accounts from work and health savings are drawn more often, so that matches are shared.
  type: fc.oneof(
    fc.constantFrom(...ACCOUNT_TYPE_IDS),
    fc.constantFrom(...(['401k', 'roth401k', '403b', 'hsa'] as const)),
  ),
  openingCents: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 100_000_000 })),
  annualReturn: maybe(rate(-0.5, 0.2)),
  annualFee: maybe(rate(0, 0.1)),
})

// Some of these are paid off within a plan, and some are charged more interest than they pay.
const loanArb = fc.record({
  kind: fc.constantFrom('mortgage', 'auto', 'student', 'personal', 'creditCard', 'medical', 'other'),
  balanceCents: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5_000_000 })),
  annualRate: fc.oneof(fc.constant(0), rate(0, 0.5)),
  paymentCents: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 500_000 })),
})

const propertyArb = fc.record({
  kind: fc.constantFrom('home', 'otherRealEstate', 'vehicle', 'other'),
  valueCents: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 100_000_000 })),
  change: fc.oneof(
    fc.record({ kind: fc.constantFrom('inflation', 'none') }),
    fc.record({ kind: fc.constant('custom' as const), rate: rate(-0.5, 0.15) }),
  ),
})

const savingArb = fc.record({
  account: fc.nat(5),
  /** One past the last income is one that was deleted. The first is drawn more often, so that matches are shared. */
  income: fc.oneof(fc.constant(0), fc.nat(4)),
  noIncome: fc.boolean(),
  from: fc.constantFrom('paycheck', 'leftover'),
  amount: fc.oneof(
    fc.record({
      kind: fc.constant('percent' as const),
      share: fc.oneof(fc.constant(0), fc.constant(1), thousandths(1)),
    }),
    fc.record({
      kind: fc.constant('amount' as const),
      cents: amountCents,
      frequency: fc.constantFrom('monthly', 'yearly', 'weekly', 'biweekly'),
      growth: growth(['inflation', 'none']),
    }),
  ),
  match: fc.oneof(
    fc.constant(null),
    fc.record({ rate: fc.oneof(fc.constant(2), thousandths(2)), upToShare: maybe(thousandths(1)) }),
  ),
})

const leftoverArb = maybe(
  fc.oneof(
    fc.record({ to: fc.constant('cash' as const) }),
    fc.record({ to: fc.constant('account' as const), account: fc.nat(5) }),
  ),
)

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
  cashType: fc.constantFrom(...ACCOUNT_TYPE_IDS.filter((type) => isCash({ type }))),
  cashToKeep: fc.record({ value: amountCents, source: fc.constantFrom('default', 'entered') }),
  cashPosition: fc.integer({ min: 0, max: 5 }),
  others: fc.array(accountArb, { maxLength: 5 }),
  incomes: fc.array(incomeArb, { maxLength: 4 }),
  expenses: fc.array(expenseArb, { maxLength: 8 }),
  savings: fc.array(savingArb, { maxLength: 5 }),
  leftover: leftoverArb,
  loans: fc.array(loanArb, { maxLength: 4 }),
  properties: fc.array(propertyArb, { maxLength: 3 }),
  investmentReturn: rate(-0.5, 0.2),
  cashReturn: rate(-0.5, 0.2),
  inflation: rate(-0.1, 0.1),
  salaryGrowth: planGrowthArb,
  expenseGrowth: planGrowthArb,
  investmentFee: rate(0, 0.1),
})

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
  accounts.splice(parts.cashPosition, 0, { ...parts.cash, type: parts.cashType })
  const accountId = (pick: number) => `account-${pick % accounts.length}`
  // An account has one contribution at most.
  const savings = [...new Map(parts.savings.map((item) => [accountId(item.account), item])).values()]

  return planSchema.parse({
    schemaVersion: 2,
    id: 'plan',
    revision: 1,
    changedAt: null,
    startMonth: toMonthKey(start),
    members: [
      {
        id: ME,
        birthMonth: toMonthKey(born),
        retirementAge: Math.min(100, Math.max(16, parts.age + parts.yearsToRetirement)),
        endAge: entered(Math.min(120, parts.age + parts.years)),
      },
    ],
    accounts: accounts.map((item, index) => ({
      ...item,
      id: `account-${index}`,
      ownerId: ME,
      name: 'Account',
      balanceMonth: null,
    })),
    incomes: parts.incomes.map((item, index) => ({
      ...item,
      id: `income-${index}`,
      ownerId: ME,
      name: 'Income',
      start: dateRef(item.start),
      end: dateRef(item.end),
      payMonth: item.frequency === 'yearly' ? item.payMonth : null,
    })),
    expenses: parts.expenses.map((item, index) => ({
      ...item,
      id: `expense-${index}`,
      name: 'Expense',
      category: 'Other',
      start: dateRef(item.start),
      end: dateRef(item.end),
      payMonth: item.frequency === 'yearly' ? item.payMonth : null,
    })),
    cashToKeep: parts.cashToKeep,
    contributions: savings.map(({ account, income, noIncome, from, amount, match }, index) => {
      const position = income % (parts.incomes.length + 1)
      const unnamed = noIncome && from === 'leftover' && amount.kind === 'amount'
      return {
        id: `saving-${index}`,
        accountId: accountId(account),
        from,
        incomeId: unnamed ? null : position === parts.incomes.length ? 'gone' : `income-${position}`,
        amount,
        match: from === 'paycheck' ? match : null,
      }
    }),
    leftover:
      parts.leftover?.to === 'account'
        ? { to: 'account', accountId: accountId(parts.leftover.account) }
        : parts.leftover,
    loans: parts.loans.map((item, index) => ({
      ...item,
      id: `loan-${index}`,
      ownerId: ME,
      name: 'Loan',
      balanceMonth: null,
    })),
    properties: parts.properties.map((item, index) => ({
      ...item,
      id: `property-${index}`,
      ownerId: ME,
      name: 'Property',
      balanceMonth: null,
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

/** A random plan with a salary from its start added, and savings from that salary, some with a match. */
const splitArb: fc.Arbitrary<PlanDoc> = fc
  .record({
    plan: planArb,
    payCents: fc.integer({ min: 1, max: 2_000_000 }),
    savings: fc.array(
      fc.record({
        type: fc.constantFrom(...(['401k', 'roth401k', '403b', 'hsa', 'brokerage'] as const)),
        share: thousandths(1),
        match: savingArb.map((saving) => saving.match),
      }),
      { minLength: 2, maxLength: 4 },
    ),
  })
  .map(({ plan, payCents, savings }) =>
    planSchema.parse({
      ...plan,
      accounts: [
        ...plan.accounts,
        ...savings.map(({ type }, index) => ({ ...plan.accounts[0], id: `split-${index}`, type, openingCents: 0 })),
      ],
      incomes: [
        ...plan.incomes,
        {
          id: 'split-salary',
          ownerId: ME,
          name: 'Salary',
          kind: 'salary',
          amountCents: payCents,
          frequency: 'monthly',
          growth: { kind: 'none' },
          start: { at: 'planStart' },
          end: { at: 'planEnd' },
          payMonth: null,
        },
      ],
      contributions: savings.map(({ share, match }, index) => ({
        id: `saving-${index}`,
        accountId: `split-${index}`,
        from: 'paycheck',
        incomeId: 'split-salary',
        amount: { kind: 'percent', share },
        match,
      })),
    }),
  )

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

/** Every pool's balance before the first month: accounts, loans as zero or less, then property. */
const openingPools = (plan: PlanDoc) => [
  ...plan.accounts.map(openingBalanceCents),
  ...plan.loans.map((loan) => 0 - loan.balanceCents),
  ...plan.properties.map((property) => property.valueCents),
]

const closingPools = (month: Projection['months'][number]) => [
  ...month.closingCents,
  ...month.owedCents.map((cents) => 0 - cents),
  ...month.propertyCents,
]

function entriesByMonth({ entries }: Projection) {
  const months = new Map<number, LedgerEntry[]>()
  for (const entry of entries) {
    const list = months.get(entry.month)
    if (list) list.push(entry)
    else months.set(entry.month, [entry])
  }
  return months
}

const centsOf = (entries: LedgerEntry[], ...kinds: LedgerEntry['kind'][]) =>
  sum(entries.filter((entry) => kinds.includes(entry.kind)).map((entry) => entry.cents))

/** What the entries of one kind added to the pools, less what they took from them. */
const netCents = (entries: LedgerEntry[], kind: LedgerEntry['kind']) =>
  sum(
    entries
      .filter((entry) => entry.kind === kind)
      .map((entry) => (typeof entry.to === 'number' ? entry.cents : -entry.cents)),
  )

const shortOf = (projection: Projection, month: number, kind?: 'expense' | 'loan') =>
  sum(
    projection.shortfalls
      .filter((s) => s.month === month && (kind === undefined || s.kind === kind))
      .map((s) => s.cents),
  )

describe('money is conserved', () => {
  it('changes net worth by exactly the movements recorded', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const byMonth = entriesByMonth(projection)
        let netWorth = sum(openingPools(plan))

        for (const m of projection.months) {
          const entries = byMonth.get(m.month) ?? []
          expect([m.incomeCents, m.matchCents, m.growthCents, m.valueChangeCents, m.feeCents, m.interestCents]).toEqual(
            [
              centsOf(entries, 'income'),
              centsOf(entries, 'match'),
              netCents(entries, 'growth'),
              netCents(entries, 'valueChange'),
              centsOf(entries, 'fee'),
              centsOf(entries, 'interest'),
            ],
          )
          const spent = m.spendingCents - shortOf(projection, m.month, 'expense')
          expect(spent).toBe(centsOf(entries, 'expense'))
          expect(m.netWorthCents - netWorth).toBe(
            m.incomeCents + m.matchCents + m.growthCents + m.valueChangeCents - m.feeCents - m.interestCents - spent,
          )
          netWorth = m.netWorthCents
        }
      }),
      RUNS,
    )
  })

  it('rebuilds every pool from its opening balance and the entries', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const byMonth = entriesByMonth(projection)
        const balances = openingPools(plan)
        let read = 0

        for (const month of projection.months) {
          for (const entry of byMonth.get(month.month) ?? []) {
            read++
            expect(Number.isSafeInteger(entry.cents) && entry.cents > 0).toBe(true)
            if (typeof entry.from === 'number') balances[entry.from]! -= entry.cents
            if (typeof entry.to === 'number') balances[entry.to]! += entry.cents
          }
          expect(closingPools(month)).toEqual(balances)
          expect(month.netWorthCents).toBe(sum(balances))
        }

        expect(read).toBe(projection.entries.length)
        expect(projection.firstShortfallMonth).toBe(projection.shortfalls[0]?.month ?? null)
      }),
      RUNS,
    )
  })

  it('never takes an asset below zero or a debt above it', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const balances = openingPools(plan)
        const debt = (pool: number) => pool >= plan.accounts.length && pool < plan.accounts.length + plan.loans.length
        const within = (pool: number) => (debt(pool) ? balances[pool]! <= 0 : balances[pool]! >= 0)

        for (const { from, to, cents } of projection.entries) {
          if (typeof from === 'number') balances[from]! -= cents
          if (typeof to === 'number') balances[to]! += cents
          for (const pool of [from, to]) if (typeof pool === 'number') expect(within(pool)).toBe(true)
        }
        for (const month of projection.months) {
          const assets = [...month.closingCents, ...month.propertyCents, ...month.owedCents]
          expect(assets.every((cents) => cents >= 0)).toBe(true)
        }
      }),
      RUNS,
    )
  })

  it('pays or records as short every cent of the payments and spending due', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const byMonth = entriesByMonth(projection)
        let owed = plan.loans.map((loan) => loan.balanceCents)

        for (const m of projection.months) {
          const entries = byMonth.get(m.month) ?? []
          const due = plan.loans.map((loan, index) => {
            const interest = sum(
              entries.filter((e) => e.kind === 'interest' && e.sourceId === loan.id).map((e) => e.cents),
            )
            return Math.min(loan.paymentCents, owed[index]! + interest)
          })

          expect(m.loanPaymentCents).toBe(sum(due))
          expect(m.loanPaymentCents + m.spendingCents).toBe(
            centsOf(entries, 'loanPayment', 'expense') + m.shortfallCents,
          )
          expect(m.shortfallCents).toBe(shortOf(projection, m.month))
          owed = m.owedCents
        }
      }),
      RUNS,
    )
  })

  it('pays off a loan with exactly its opening balance and its interest', async () => {
    let paidOff = 0

    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        plan.loans.forEach((loan, index) => {
          const end = projection.months.findIndex((m) => m.owedCents[index] === 0)
          if (loan.balanceCents === 0 || end === -1) return
          paidOff++
          const of = (kind: LedgerEntry['kind']) =>
            sum(projection.entries.filter((e) => e.kind === kind && e.sourceId === loan.id).map((e) => e.cents))

          expect(of('loanPayment')).toBe(loan.balanceCents + of('interest'))
          expect(projection.months.slice(end).every((m) => m.owedCents[index] === 0)).toBe(true)
        })
      }),
      RUNS,
    )

    expect(paidOff).toBeGreaterThan(0)
  })

  // With enough cash nothing goes short, so what each expense is paid then is what it asks for.
  it('covers or records every cent that each expense asks for', async () => {
    await fc.assert(
      fc.property(planArb, (plan) => {
        const rich = planSchema.parse({
          ...plan,
          accounts: plan.accounts.map((a) =>
            isCash(a) ? { ...a, openingCents: 100_000_000_000_000, annualReturn: 0, annualFee: 0 } : a,
          ),
        })
        const perExpense = (projection: Projection) => {
          const totals = new Map<string, number>()
          const add = (month: number, id: string, cents: number) =>
            totals.set(`${month} ${id}`, (totals.get(`${month} ${id}`) ?? 0) + cents)
          for (const e of projection.entries) if (e.kind === 'expense') add(e.month, e.sourceId!, e.cents)
          for (const s of projection.shortfalls) if (s.kind === 'expense') add(s.month, s.sourceId, s.cents)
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

/** What the entries of a month say was saved, apart from the engine's own totals. */
function savingsIn(plan: PlanDoc, entries: LedgerEntry[]) {
  const sources = new Map(plan.contributions.map((item) => [item.id, item]))
  const of = (from: 'paycheck' | 'leftover') =>
    entries.filter((e) => e.kind === 'contribution' && sources.get(e.sourceId!)!.from === from)
  const total = (list: LedgerEntry[]) => sum(list.map((e) => e.cents))
  return { sources, fromPay: of('paycheck'), payCents: total(of('paycheck')), restSavedCents: total(of('leftover')) }
}

describe('savings', () => {
  it('splits what was left into the refill, the leftover savings and the rest', async () => {
    const seen = { refilled: 0, saved: 0, placed: 0 }

    await fc.assert(
      fc.property(planArb, (plan) => {
        const projection = project(plan)
        const byMonth = entriesByMonth(projection)
        const receiving = plan.accounts.findIndex(isCash)
        const chosen = plan.leftover?.to === 'account' ? plan.leftover.accountId : null
        const destination = plan.accounts.findIndex(({ id }) => id === chosen)
        const places = destination !== -1 && destination !== receiving
        let balance = openingBalanceCents(plan.accounts[receiving]!)

        projection.months.forEach((m, k) => {
          const entries = byMonth.get(m.month) ?? []
          const { payCents, restSavedCents } = savingsIn(plan, entries)
          const paid = centsOf(entries, 'loanPayment', 'expense')
          const left = Math.max(0, m.incomeCents - payCents - paid)

          expect(m.refillCents + restSavedCents + m.restCents).toBe(left)
          expect(Math.min(m.refillCents, m.restCents)).toBeGreaterThanOrEqual(0)
          expect([m.savedCents, m.paycheckSavedCents]).toEqual([payCents + restSavedCents, payCents])
          expect(centsOf(entries, 'leftover')).toBe(places ? m.restCents : 0)

          // The receiving account once the month's income, savings from pay, payments and spending have moved.
          const spentFromIt = sum(
            entries
              .filter((e) => e.kind === 'loanPayment' || e.kind === 'expense')
              .map((e) => (e.from === receiving ? e.cents : 0)),
          )
          const held = balance + m.incomeCents - payCents - spentFromIt
          const keep = growCents(plan.cashToKeep.value, plan.assumptions.inflation.value, k)
          const free = restSavedCents + m.restCents
          if (free > 0) expect(held - free).toBeGreaterThanOrEqual(keep)
          if (m.refillCents > 0) expect(held - free).toBeLessThanOrEqual(keep)

          seen.refilled += m.refillCents > 0 ? 1 : 0
          seen.saved += restSavedCents > 0 ? 1 : 0
          seen.placed += places && m.restCents > 0 ? 1 : 0
          balance = m.closingCents[receiving]!
        })
      }),
      RUNS,
    )

    expect(Object.values(seen).every((count) => count > 0)).toBe(true)
  })

  it('never saves more from a salary than it pays, or matches more than the rate times what was saved', async () => {
    const seen = { matched: 0, shared: 0 }

    await fc.assert(
      fc.property(fc.oneof(planArb, splitArb), (plan) => {
        const projection = project(plan)

        for (const entries of entriesByMonth(projection).values()) {
          const { sources, fromPay, payCents } = savingsIn(plan, entries)
          const paid = (incomeId: string | null) =>
            sum(entries.filter((e) => e.kind === 'income' && e.sourceId === incomeId).map((e) => e.cents))
          const savedFrom = (incomeId: string | null) =>
            sum(fromPay.filter((e) => sources.get(e.sourceId!)!.incomeId === incomeId).map((e) => e.cents))

          for (const e of fromPay) {
            const { incomeId } = sources.get(e.sourceId!)!
            expect(savedFrom(incomeId)).toBeLessThanOrEqual(paid(incomeId))
          }

          const matches = entries.filter((e) => e.kind === 'match')
          for (const e of matches) {
            const { incomeId, match, accountId } = sources.get(e.sourceId!)!
            expect(accountType(plan.accounts.find((a) => a.id === accountId)!.type).matchOffered).toBe(true)
            expect(e.from).toBe('employer')
            expect(e.cents).toBeLessThanOrEqual(shareCents(savedFrom(incomeId), match!.rate))
            if (match!.upToShare !== null) {
              expect(e.cents).toBeLessThanOrEqual(shareCents(shareCents(paid(incomeId), match!.upToShare), match!.rate))
            }
            const own = sum(fromPay.filter((c) => c.sourceId === e.sourceId).map((c) => c.cents))
            seen.matched++
            seen.shared += e.cents > shareCents(own, match!.rate) ? 1 : 0
          }
          // No saving is counted by two matches, so together they stay within the highest rate on all of them.
          const highest = Math.max(0, ...plan.contributions.map((c) => c.match?.rate ?? 0))
          expect(sum(matches.map((e) => e.cents))).toBeLessThanOrEqual(payCents * highest + matches.length / 2)
        }
      }),
      { numRuns: 500 },
    )

    expect(seen.matched).toBeGreaterThan(0)
    expect(seen.shared).toBeGreaterThan(0)
  })

  it('saves the same total from what is left in whatever order those savings are', async () => {
    let reordered = 0

    await fc.assert(
      fc.property(planArb, (plan) => {
        const fromRest = plan.contributions.filter((c) => c.from === 'leftover').reverse()
        reordered += fromRest.length > 1 ? 1 : 0
        let next = 0
        const other = {
          ...plan,
          contributions: plan.contributions.map((c) => (c.from === 'leftover' ? fromRest[next++]! : c)),
        }
        const totals = (p: Projection) => p.months.map((m) => [m.savedCents, m.matchCents, m.refillCents, m.restCents])

        expect(totals(project(other))).toEqual(totals(project(plan)))
      }),
      RUNS,
    )

    expect(reordered).toBeGreaterThan(0)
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
        const cashAccount = projection.accounts.map(isCash)

        const retirement = projection.accounts.map(({ type }) => accountType(type).chartGroup === 'retirement')
        const expected = projection.months.map((m) => {
          const flow = mode === 'today' ? m.flowIndex : 1
          const balance = mode === 'today' ? m.balanceIndex : 1
          return {
            month: m.month,
            incomeCents: m.incomeCents / flow,
            matchCents: m.matchCents / flow,
            loanPaymentCents: m.loanPaymentCents / flow,
            spendingCents: m.spendingCents / flow,
            savedCents: m.savedCents / flow,
            leftOverCents: (m.incomeCents - m.spendingCents - m.loanPaymentCents - m.savedCents) / flow,
            shortfallCents: m.shortfallCents < 50 ? 0 : m.shortfallCents / flow,
            growthAfterFeesCents: (m.growthCents - m.feeCents) / balance,
            cashCents: sum(m.closingCents.filter((_, i) => cashAccount[i])) / balance,
            investmentCents: sum(m.closingCents.filter((_, i) => !cashAccount[i])) / balance,
            retirementCents: sum(m.closingCents.filter((_, i) => retirement[i])) / balance,
            propertyCents: sum(m.propertyCents) / balance,
            owedCents: sum(m.owedCents) / balance,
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
            'matchCents',
            'loanPaymentCents',
            'spendingCents',
            'savedCents',
            'leftOverCents',
            'shortfallCents',
            'growthAfterFeesCents',
          ] as const) {
            expect(row[key]).toBe(sum(row.months.map((m) => m[key])))
          }
          for (const key of [
            'cashCents',
            'investmentCents',
            'retirementCents',
            'propertyCents',
            'owedCents',
            'netWorthCents',
          ] as const) {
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
        expect(today.loanPaymentCents).toBe(future.loanPaymentCents)
        expect(today.owedCents).toBeCloseTo(future.owedCents / oneMonth, 4)
        expect(today.propertyCents).toBeCloseTo(future.propertyCents / oneMonth, 4)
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
  { at: 'month', month: '1900-01' },
  { at: 'month', month: '2199-12' },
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
    loans: fc.array(
      fc.record({
        balanceCents: fc.constantFrom(0, TRILLION),
        annualRate: fc.constantFrom(0, 0.5),
        paymentCents: fc.constantFrom(0, 1, TRILLION),
      }),
      { maxLength: 2 },
    ),
    properties: fc.array(fc.record({ valueCents: fc.constantFrom(0, TRILLION), rate: fc.constantFrom(-0.5, 0, 0.5) }), {
      maxLength: 2,
    }),
    saving: fc.option(
      fc.record({
        from: fc.constantFrom('paycheck', 'leftover'),
        amount: fc.constantFrom(
          { kind: 'percent', share: 1 },
          { kind: 'amount', cents: TRILLION, frequency: 'weekly', growth: { kind: 'custom', rate: 0.3 } },
        ),
        match: fc.boolean(),
      }),
      { nil: null },
    ),
    cashToKeepCents: fc.constantFrom(0, TRILLION),
    placed: fc.boolean(),
  })
  .map((parts) => {
    const items = <T extends { growth: unknown }>(list: T[], name: string, follow: string) =>
      list.map((item, index) => ({
        ...item,
        id: `${name}-${index}`,
        name,
        growth: parts.follow ? { kind: follow } : item.growth,
        payMonth: null,
      }))
    return planSchema.parse({
      schemaVersion: 2,
      id: 'plan',
      revision: 1,
      changedAt: null,
      startMonth: '2027-01',
      members: [
        { id: ME, birthMonth: toMonthKey((2027 - parts.age) * 12), retirementAge: 65, endAge: entered(parts.endAge) },
      ],
      // The second account is a 401(k), so that its match applies.
      accounts: (['cash', 'investment'] as const).map((id) => ({
        id,
        ownerId: ME,
        type: id === 'cash' ? 'cash' : '401k',
        name: id,
        openingCents: parts.openingCents,
        annualReturn: parts.annualReturn,
        annualFee: parts.annualFee,
        balanceMonth: null,
      })),
      incomes: items(parts.incomes, 'income', 'inflation').map((item) => ({ ...item, ownerId: ME, kind: 'other' })),
      expenses: items(parts.expenses, 'expense', 'planExpenseGrowth').map((item) => ({ ...item, category: 'Other' })),
      cashToKeep: { value: parts.cashToKeepCents, source: 'entered' },
      contributions: parts.saving
        ? [
            {
              id: 'saving',
              accountId: 'investment',
              from: parts.saving.from,
              incomeId: 'income-0',
              amount: parts.saving.amount,
              match: parts.saving.match && parts.saving.from === 'paycheck' ? { rate: 2, upToShare: null } : null,
            },
          ]
        : [],
      leftover: parts.placed ? { to: 'account', accountId: 'investment' } : null,
      loans: parts.loans.map((item, index) => ({
        ...item,
        id: `loan-${index}`,
        ownerId: ME,
        kind: 'other',
        name: 'Loan',
        balanceMonth: null,
      })),
      properties: parts.properties.map(({ valueCents, rate }, index) => ({
        id: `property-${index}`,
        ownerId: ME,
        kind: 'other',
        name: 'Property',
        valueCents,
        change: { kind: 'custom', rate },
        balanceMonth: null,
      })),
      assumptions: rates({ inflation: parts.inflation }),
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
    const [sample] = (await fc.sample(planArb, { numRuns: 1, seed: 1 })) as [PlanDoc]
    const plan: PlanDoc = { ...sample, contributions: [], leftover: null }
    const member = plan.members[0]!
    const cash = plan.accounts[0]!
    const bad: unknown[] = [
      { ...plan, startMonth: '2027-13' },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: TRILLION + 1 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: -1 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', openingCents: 0.5 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', annualReturn: 0.51 }] },
      { ...plan, accounts: [{ ...cash, type: 'cash', annualFee: 0.11 }] },
      { ...plan, accounts: [cash, { ...cash, id: 'unknown', type: 'pension' }] },
      { ...plan, accounts: [{ ...cash, type: 'investment' }] },
      { ...plan, members: [{ ...member, endAge: entered(121) }] },
      { ...plan, members: [{ ...member, birthMonth: '2030-01' }] },
      { ...plan, assumptions: { ...plan.assumptions, inflation: entered(0.31) } },
      { ...plan, assumptions: { ...plan.assumptions, inflation: entered(Number.NaN) } },
    ]

    // A plan with one of each new item, which each case below breaks in one way.
    const accounts = [{ ...cash, id: 'cash', type: 'cash' as const }]
    const saving = {
      id: 'saving',
      accountId: 'cash',
      from: 'leftover',
      incomeId: null,
      amount: { kind: 'amount', cents: 100, frequency: 'monthly', growth: { kind: 'none' } },
      match: null,
    }
    const loan = {
      id: 'loan',
      ownerId: ME,
      kind: 'auto',
      name: 'Car',
      balanceCents: 100,
      annualRate: 0.5,
      paymentCents: 1,
      balanceMonth: null,
    }
    const salary = {
      id: 'salary',
      ownerId: ME,
      name: 'Salary',
      kind: 'salary',
      amountCents: 100,
      frequency: 'yearly',
      growth: { kind: 'none' },
      start: { at: 'planStart' },
      end: { at: 'planEnd' },
      payMonth: 3,
    }
    const full = { ...plan, accounts, incomes: [salary], expenses: [], contributions: [saving], loans: [loan] }
    const many = (count: number) => Array.from({ length: count }, (_, index) => String(index))
    bad.push(
      { ...full, accounts: many(101).map((id) => ({ ...accounts[0], id: id === '0' ? 'cash' : id })) },
      { ...full, expenses: many(301).map((id) => ({ ...monthlyExpense(1), id })) },
      { ...full, contributions: [saving, { ...saving, id: 'again' }] },
      { ...full, contributions: [{ ...saving, accountId: 'gone' }] },
      { ...full, contributions: [{ ...saving, match: { rate: 0.5, upToShare: null } }] },
      { ...full, contributions: [{ ...saving, from: 'paycheck' }] },
      { ...full, loans: [{ ...loan, annualRate: 0.51 }] },
      { ...full, incomes: [{ ...salary, frequency: 'monthly' }] },
      { ...full, leftover: { to: 'account', accountId: 'gone' } },
    )

    expect(planSchema.safeParse(plan).success).toBe(true)
    expect(planSchema.safeParse(full).success).toBe(true)
    expect(bad.map((item) => planSchema.safeParse(item).success)).toEqual(bad.map(() => false))
  })
})
