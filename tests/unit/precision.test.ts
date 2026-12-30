import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { splitAnnualCents } from '@/domain/money'
import { planSchema } from '@/domain/plan'
import { simulatePlan } from '@/engines/projection/simulate'
import { paycheckWarning } from '@/engines/projection/summary'
import { entered, ME, rates } from './plans'

// The reference below is written from the documented rules alone, with 40-digit decimals. It uses no engine code.

const Exact = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
type Exact = InstanceType<typeof Exact>

type Flow = {
  yearlyCents: number
  from: number
  to: number
  rate: number
  /** The month the amount is entered for. */
  base: number
  once?: boolean
  /** The calendar month (1 to 12) a yearly amount is paid in. */
  payMonth?: number
}

type Holding = { cents: number; annualReturn: number; annualFee: number }

type Debt = { cents: number; annualRate: number; paymentCents: number }

type Valued = { cents: number; annualChange: number }

/** A saving into a holding: a share of what an income paid, or a set amount. */
type Saving = {
  holding: number
  income?: number
  share?: number
  set?: Flow
  /** The paycheck savings its match counts, by their place among them. */
  match?: { rate: number; upToShare: number; counts: number[] }
}

type Savings = { paycheck: Saving[]; leftover: Saving[]; keepCents: number; keepRate: number; destination: number }

/** Month 0 is January 2027. The first holding is the cash account. */
type Scenario = {
  months: number
  holdings: Holding[]
  incomes: Flow[]
  expenses: Flow[]
  loans?: Debt[]
  properties?: Valued[]
  savings?: Savings
}

/**
 * For each month, the closing balance of every account, then what each loan owes, then each property's value, and with
 * savings the match, what was saved, the refill and the rest.
 */
function reference(
  { months, holdings, incomes, expenses, loans = [], properties = [], savings }: Scenario,
  round: (cents: Exact) => Exact,
) {
  const balances = holdings.map((h) => new Exact(h.cents))
  const owed = loans.map((loan) => new Exact(loan.cents))
  const values = properties.map((property) => new Exact(property.cents))
  const share = (yearly: number, count: number) => new Exact(yearly).times(count).div(12)
  const amount = (flow: Flow, month: number) => {
    if (month < flow.from || month >= flow.to) return new Exact(0)
    const calendarMonth = (month % 12) + 1
    const whole = flow.once || flow.payMonth !== undefined
    if (flow.payMonth !== undefined && flow.payMonth !== calendarMonth) return new Exact(0)
    const base = whole
      ? new Exact(flow.yearlyCents)
      : round(share(flow.yearlyCents, calendarMonth)).minus(round(share(flow.yearlyCents, calendarMonth - 1)))
    return round(base.times(new Exact(1).plus(flow.rate).pow(new Exact(month - flow.base).div(12))))
  }
  const monthly = (annual: number) => new Exact(1).plus(annual).pow(new Exact(1).div(12))
  const factors = holdings.map((h) => ({
    growth: monthly(h.annualReturn).minus(1),
    fee: new Exact(1).minus(monthly(-h.annualFee)),
  }))

  const valueFactors = properties.map((property) => monthly(property.annualChange).minus(1))
  /** Takes from the holdings in their order, and returns what was taken. */
  const draw = (due: Exact) => {
    let unpaid = due
    balances.forEach((balance, index) => {
      const taken = Exact.min(balance, unpaid)
      balances[index] = balance.minus(taken)
      unpaid = unpaid.minus(taken)
    })
    return due.minus(unpaid)
  }

  const total = (values: Exact[]) => values.reduce((sum, value) => sum.plus(value), new Exact(0))
  /** Moves cents from the receiving account to another. */
  const move = (to: number, cents: Exact) => {
    balances[0] = balances[0]!.minus(cents)
    balances[to] = balances[to]!.plus(cents)
  }

  return Array.from({ length: months }, (_, month) => {
    const pay = incomes.map((flow) => amount(flow, month))
    for (const cents of pay) balances[0] = balances[0]!.plus(cents)
    const wanted = (saving: Saving) =>
      saving.set ? amount(saving.set, month) : round(pay[saving.income!]!.times(saving.share!))

    const payLeft = [...pay]
    const fromPay = (savings?.paycheck ?? []).map((saving) => {
      const cents = Exact.min(wanted(saving), payLeft[saving.income!]!)
      payLeft[saving.income!] = payLeft[saving.income!]!.minus(cents)
      move(saving.holding, cents)
      return cents
    })
    const matched = (savings?.paycheck ?? []).map(({ holding, income, match }) => {
      if (!match) return new Exact(0)
      const counted = total(match.counts.map((place) => fromPay[place]!))
      const limited = Exact.min(counted, round(pay[income!]!.times(match.upToShare)))
      const cents = round(limited.times(match.rate))
      balances[holding] = balances[holding]!.plus(cents)
      return cents
    })

    let paid = new Exact(0)
    loans.forEach((loan, index) => {
      const charged = owed[index]!.plus(round(owed[index]!.times(loan.annualRate).div(12)))
      const taken = draw(Exact.min(charged, loan.paymentCents))
      owed[index] = charged.minus(taken)
      paid = paid.plus(taken)
    })
    for (const flow of expenses) paid = paid.plus(draw(amount(flow, month)))

    const figures: Exact[] = []
    if (savings) {
      const left = Exact.max(0, total(pay).minus(total(fromPay)).minus(paid))
      const keep = round(
        new Exact(savings.keepCents).times(new Exact(1).plus(savings.keepRate).pow(new Exact(month).div(12))),
      )
      let free = Exact.max(0, Exact.min(left, balances[0]!.minus(keep)))
      const refill = left.minus(free)
      let saved = total(fromPay)
      for (const saving of savings.leftover) {
        const cents = Exact.min(wanted(saving), free)
        free = free.minus(cents)
        saved = saved.plus(cents)
        move(saving.holding, cents)
      }
      move(savings.destination, free)
      figures.push(total(matched), saved, refill, free)
    }

    factors.forEach(({ growth, fee }, index) => {
      const grown = balances[index]!.plus(round(balances[index]!.times(growth)))
      balances[index] = grown.minus(round(grown.times(fee)))
    })
    valueFactors.forEach((factor, index) => {
      values[index] = values[index]!.plus(round(values[index]!.times(factor)))
    })
    return [...balances, ...owed, ...values, ...figures].map((balance) => balance.toNumber())
  })
}

const INFLATION = 0.025

const holdings: Holding[] = [
  { cents: 3_000_000, annualReturn: 0.01, annualFee: 0 },
  { cents: 10_000_000, annualReturn: 0.06, annualFee: 0.005 },
  { cents: 5_000_000, annualReturn: 0.05, annualFee: 0 },
]

const month = (index: number) => ({
  at: 'month' as const,
  month: `${2027 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
})

/** The same scenario as a saved plan. Born January 1992, retiring at 65 and planned to 95: 60 years. */
function scenario(yearlySalaryCents: number) {
  const account = (index: number) => ({
    id: `account-${index}`,
    ownerId: ME,
    type: index === 0 ? 'cash' : 'investment',
    name: 'Account',
    openingCents: holdings[index]!.cents,
    annualReturn: holdings[index]!.annualReturn,
    annualFee: holdings[index]!.annualFee,
    balanceMonth: null,
  })
  const item = (id: string, amountCents: number, frequency: string, growth: object, from: number, to: number) => ({
    id,
    name: id,
    amountCents,
    frequency,
    growth,
    start: month(from),
    end: month(to),
    payMonth: null,
  })
  const income = (...args: Parameters<typeof item>) => ({ ...item(...args), ownerId: ME, kind: 'other' })
  const expense = (...args: Parameters<typeof item>) => ({ ...item(...args), category: 'Other' })

  const plan = planSchema.parse({
    schemaVersion: 2,
    id: 'plan',
    revision: 1,
    changedAt: null,
    startMonth: '2027-01',
    members: [{ id: ME, birthMonth: '1992-01', retirementAge: 65, endAge: entered(95) }],
    accounts: [account(0), account(1), account(2)],
    incomes: [
      income('salary', yearlySalaryCents, 'yearly', { kind: 'planSalaryGrowth' }, 0, 360),
      income('side', 15_000, 'weekly', { kind: 'custom', rate: 0.02 }, 24, 720),
      income('gift', 2_500_000, 'once', { kind: 'inflation' }, 120, 0),
    ],
    expenses: [
      expense('rent', 200_000, 'monthly', { kind: 'planExpenseGrowth' }, 0, 720),
      expense('travel', 600_000, 'yearly', { kind: 'custom', rate: 0.04 }, 0, 720),
      expense('care', 30_000, 'biweekly', { kind: 'none' }, 12, 240),
    ],
    cashToKeep: { value: holdings[0]!.cents, source: 'default' },
    contributions: [],
    leftover: null,
    loans: [],
    properties: [],
    assumptions: rates({ inflation: INFLATION }),
  })

  const flows: Scenario = {
    months: 720,
    holdings,
    incomes: [
      { yearlyCents: yearlySalaryCents, from: 0, to: 360, rate: INFLATION, base: 0 },
      { yearlyCents: 15_000 * 52, from: 24, to: 720, rate: 0.02, base: 24 },
      { yearlyCents: 2_500_000, from: 120, to: 121, rate: INFLATION, base: 0, once: true },
    ],
    expenses: [
      { yearlyCents: 200_000 * 12, from: 0, to: 720, rate: INFLATION, base: 0 },
      { yearlyCents: 600_000, from: 0, to: 720, rate: 0.04, base: 0 },
      { yearlyCents: 30_000 * 26, from: 12, to: 240, rate: 0, base: 12 },
    ],
  }

  return { plan, flows }
}

describe.each([
  { name: 'money that lasts', salaryCents: 9_000_000, runsShort: false },
  { name: 'money that runs out', salaryCents: 4_000_000, runsShort: true },
])('60 years of $name', ({ salaryCents, runsShort }) => {
  const { plan, flows } = scenario(salaryCents)
  const outcome = simulatePlan(plan)
  if (!outcome.ok) throw new Error(outcome.reason)
  const { months, entries, firstShortfallMonth } = outcome.projection
  const closing = months.map((m) => m.closingCents)

  it('covers the case it is meant to', () => {
    expect(months).toHaveLength(720)
    expect(firstShortfallMonth !== null).toBe(runsShort)
  })

  it('matches a decimal reference that rounds the same postings, to the cent', () => {
    expect(closing).toEqual(reference(flows, (cents) => cents.toDecimalPlaces(0)))
  })

  it('stays within one cent per posting of a decimal reference that never rounds', () => {
    const exact = reference(flows, (cents) => cents)
    let postings = 0
    let read = 0

    closing.forEach((balances, index) => {
      while (entries[read]?.month === months[index]!.month) {
        read++
        postings++
      }
      balances.forEach((cents, account) => {
        expect(Math.abs(cents - exact[index]![account]!)).toBeLessThanOrEqual(postings)
      })
    })
  })
})

const loans: Debt[] = [
  { cents: 30_000_000, annualRate: 0.0675, paymentCents: 194_580 },
  { cents: 2_000_000, annualRate: 0.049, paymentCents: 37_650 },
  // Charged $58.33 and paid $50.00, so it only grows.
  { cents: 1_000_000, annualRate: 0.07, paymentCents: 5_000 },
]

const properties: Valued[] = [
  { cents: 40_000_000, annualChange: 0.03 },
  { cents: 3_000_000, annualChange: -0.15 },
  { cents: 8_000_000, annualChange: INFLATION },
]

/** The first scenario with loans, property, a bonus each March and a tax bill each December. */
function owing(yearlySalaryCents: number) {
  const base = scenario(yearlySalaryCents)
  const [salary] = base.plan.incomes
  const [, travel] = base.plan.expenses
  const plan = planSchema.parse({
    ...base.plan,
    incomes: [
      ...base.plan.incomes,
      { ...salary, id: 'bonus', amountCents: 1_000_000, growth: { kind: 'inflation' }, payMonth: 3 },
    ],
    expenses: [
      ...base.plan.expenses,
      { ...travel, id: 'tax', amountCents: 480_000, growth: { kind: 'planExpenseGrowth' }, payMonth: 12 },
    ],
    loans: loans.map(({ cents, annualRate, paymentCents }, index) => ({
      id: `loan-${index}`,
      ownerId: ME,
      kind: 'other',
      name: 'Loan',
      balanceCents: cents,
      annualRate,
      paymentCents,
      balanceMonth: null,
    })),
    properties: properties.map(({ cents }, index) => ({
      id: `property-${index}`,
      ownerId: ME,
      kind: 'other',
      name: 'Property',
      valueCents: cents,
      change: index === 2 ? { kind: 'inflation' } : { kind: 'custom', rate: properties[index]!.annualChange },
      balanceMonth: null,
    })),
  })

  const flows: Scenario = {
    ...base.flows,
    incomes: [
      ...base.flows.incomes,
      { yearlyCents: 1_000_000, from: 0, to: 360, rate: INFLATION, base: 0, payMonth: 3 },
    ],
    expenses: [
      ...base.flows.expenses,
      { yearlyCents: 480_000, from: 0, to: 720, rate: INFLATION, base: 0, payMonth: 12 },
    ],
    loans,
    properties,
  }

  return { plan, flows }
}

describe.each([
  { name: 'loans and property with money that lasts', salaryCents: 12_000_000, runsShort: false },
  { name: 'loans and property with money that runs out', salaryCents: 4_000_000, runsShort: true },
])('60 years of $name', ({ salaryCents, runsShort }) => {
  const { plan, flows } = owing(salaryCents)
  const outcome = simulatePlan(plan)
  if (!outcome.ok) throw new Error(outcome.reason)
  const { months, firstShortfallMonth } = outcome.projection

  it('covers the case it is meant to', () => {
    expect(firstShortfallMonth !== null).toBe(runsShort)
    const [mortgage, car, growing] = months.at(-1)!.owedCents
    expect([mortgage, car, growing! > 1_000_000]).toEqual([0, 0, true])
  })

  it('matches a decimal reference that rounds the same postings, to the cent', () => {
    const all = months.map((m) => [...m.closingCents, ...m.owedCents, ...m.propertyCents])

    expect(all).toEqual(reference(flows, (cents) => cents.toDecimalPlaces(0)))
  })
})

const savingHoldings: Holding[] = [
  { cents: 3_000_000, annualReturn: 0.01, annualFee: 0 },
  { cents: 2_000_000, annualReturn: 0.06, annualFee: 0.005 },
  { cents: 500_000, annualReturn: 0.06, annualFee: 0 },
  { cents: 1_000_000, annualReturn: 0.05, annualFee: 0 },
  { cents: 4_000_000, annualReturn: 0.055, annualFee: 0.001 },
]

/**
 * The first scenario with a 401(k), a Roth 401(k) counted in its match, a Roth IRA filled from what is left, $30,000
 * of cash to keep and the rest into a brokerage account.
 */
function saving(yearlySalaryCents: number) {
  const base = scenario(yearlySalaryCents)
  const [cash] = base.plan.accounts
  const inflating = { kind: 'inflation' }
  const set = (cents: number, frequency: string) => ({ kind: 'amount', cents, frequency, growth: inflating })
  const plan = planSchema.parse({
    ...base.plan,
    accounts: (['cash', '401k', 'roth401k', 'rothIra', 'brokerage'] as const).map((type, index) => ({
      ...cash,
      id: `account-${index}`,
      type,
      openingCents: savingHoldings[index]!.cents,
      annualReturn: savingHoldings[index]!.annualReturn,
      annualFee: savingHoldings[index]!.annualFee,
    })),
    cashToKeep: { value: savingHoldings[0]!.cents, source: 'default' },
    contributions: [
      {
        id: 'pretax',
        accountId: 'account-1',
        from: 'paycheck',
        incomeId: 'salary',
        amount: { kind: 'percent', share: 0.045 },
        match: { rate: 0.5, upToShare: 0.06 },
      },
      {
        id: 'roth',
        accountId: 'account-2',
        from: 'paycheck',
        incomeId: 'salary',
        amount: set(35_000, 'monthly'),
        match: null,
      },
      {
        id: 'ira',
        accountId: 'account-3',
        from: 'leftover',
        incomeId: null,
        amount: set(700_000, 'yearly'),
        match: null,
      },
    ],
    leftover: { to: 'account', accountId: 'account-4' },
  })

  const setFlow = (yearlyCents: number, to: number): Flow => ({ yearlyCents, from: 0, to, rate: INFLATION, base: 0 })
  const flows: Scenario = {
    ...base.flows,
    holdings: savingHoldings,
    savings: {
      paycheck: [
        { holding: 1, income: 0, share: 0.045, match: { rate: 0.5, upToShare: 0.06, counts: [0, 1] } },
        { holding: 2, income: 0, set: setFlow(35_000 * 12, 360) },
      ],
      leftover: [{ holding: 3, set: setFlow(700_000, 720) }],
      keepCents: savingHoldings[0]!.cents,
      keepRate: INFLATION,
      destination: 4,
    },
  }

  return { plan, flows }
}

describe.each([
  { name: 'savings with pay to spare', salaryCents: 12_000_000, drawsOnSavings: false },
  { name: 'savings that pay cannot carry', salaryCents: 3_000_000, drawsOnSavings: true },
])('60 years of $name', ({ salaryCents, drawsOnSavings }) => {
  const { plan, flows } = saving(salaryCents)
  const outcome = simulatePlan(plan)
  if (!outcome.ok) throw new Error(outcome.reason)
  const { months } = outcome.projection

  it('covers the case it is meant to', () => {
    expect(paycheckWarning(outcome.projection, 'future') !== null).toBe(drawsOnSavings)
    const some = (figure: (m: (typeof months)[number]) => number) => months.some((m) => figure(m) > 0)
    // Short of pay, cash never gets back to the amount to keep, so nothing is left to place.
    expect([some((m) => m.matchCents), some((m) => m.refillCents), some((m) => m.restCents)]).toEqual([
      true,
      true,
      !drawsOnSavings,
    ])
  })

  it('matches a decimal reference that rounds the same postings, to the cent', () => {
    const all = months.map((m) => [...m.closingCents, m.matchCents, m.savedCents, m.refillCents, m.restCents])

    expect(all).toEqual(reference(flows, (cents) => cents.toDecimalPlaces(0)))
  })
})

describe('very large amounts', () => {
  // Each share is round(A x j / 12) less the same for j - 1, worked here in whole numbers. A x j passes the
  // largest exact number for a weekly amount near $1 trillion.
  it('splits a yearly amount to the cent', () => {
    const yearly = 65_643_052_049_390 * 52
    const upTo = (j: number) => (BigInt(yearly) * BigInt(j) * 2n + 12n) / 24n
    const shares = Array.from({ length: 12 }, (_, i) => splitAnnualCents(yearly, i + 1))

    // August, where floating point is a cent out.
    expect(shares[7]).toBe(284_453_225_547_356)
    expect(shares).toEqual(Array.from({ length: 12 }, (_, i) => Number(upTo(i + 1) - upTo(i))))
  })
})
