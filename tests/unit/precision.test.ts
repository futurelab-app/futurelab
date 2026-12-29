import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { splitAnnualCents } from '@/domain/money'
import { planSchema } from '@/domain/plan'
import { simulatePlan } from '@/engines/projection/simulate'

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
}

type Holding = { cents: number; annualReturn: number; annualFee: number }

/** Month 0 is January 2027. The first holding is the cash account. */
type Scenario = { months: number; holdings: Holding[]; incomes: Flow[]; expenses: Flow[] }

/** Closing balances per month. `round` is applied to every posting. */
function reference({ months, holdings, incomes, expenses }: Scenario, round: (cents: Exact) => Exact) {
  const balances = holdings.map((h) => new Exact(h.cents))
  const share = (yearly: number, count: number) => new Exact(yearly).times(count).div(12)
  const amount = (flow: Flow, month: number) => {
    if (month < flow.from || month >= flow.to) return new Exact(0)
    const calendarMonth = (month % 12) + 1
    const base = flow.once
      ? new Exact(flow.yearlyCents)
      : round(share(flow.yearlyCents, calendarMonth)).minus(round(share(flow.yearlyCents, calendarMonth - 1)))
    return round(base.times(new Exact(1).plus(flow.rate).pow(new Exact(month - flow.base).div(12))))
  }
  const monthly = (annual: number) => new Exact(1).plus(annual).pow(new Exact(1).div(12))

  return Array.from({ length: months }, (_, month) => {
    for (const flow of incomes) balances[0] = balances[0]!.plus(amount(flow, month))
    for (const flow of expenses) {
      let unpaid = amount(flow, month)
      balances.forEach((balance, index) => {
        const taken = Exact.min(balance, unpaid)
        balances[index] = balance.minus(taken)
        unpaid = unpaid.minus(taken)
      })
    }
    holdings.forEach((holding, index) => {
      const grown = balances[index]!.plus(round(balances[index]!.times(monthly(holding.annualReturn).minus(1))))
      const fee = new Exact(1).minus(monthly(-holding.annualFee))
      balances[index] = grown.minus(round(grown.times(fee)))
    })
    return balances.map((balance) => balance.toNumber())
  })
}

const INFLATION = 0.025
const ME = 'me'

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
  const entered = <T>(value: T) => ({ value, source: 'entered' as const })
  const account = (index: number) => ({
    id: `account-${index}`,
    ownerId: ME,
    type: index === 0 ? 'cash' : 'investment',
    name: 'Account',
    openingCents: holdings[index]!.cents,
    annualReturn: holdings[index]!.annualReturn,
    annualFee: holdings[index]!.annualFee,
  })
  const item = (id: string, amountCents: number, frequency: string, growth: object, from: number, to: number) => ({
    id,
    name: id,
    amountCents,
    frequency,
    growth,
    start: month(from),
    end: month(to),
  })
  const income = (...args: Parameters<typeof item>) => ({ ...item(...args), ownerId: ME, kind: 'other' })
  const expense = (...args: Parameters<typeof item>) => ({ ...item(...args), category: 'Other' })

  const plan = planSchema.parse({
    schemaVersion: 1,
    id: 'plan',
    revision: 1,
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
    assumptions: {
      investmentReturn: entered(0),
      cashReturn: entered(0),
      inflation: entered(INFLATION),
      salaryGrowth: entered({ follow: 'inflation' }),
      expenseGrowth: entered({ follow: 'inflation' }),
      investmentFee: entered(0),
    },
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
