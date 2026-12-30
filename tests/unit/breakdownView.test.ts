import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { toMonthIndex, toMonthKey } from '@/domain/months'
import type { PlanDoc } from '@/domain/plan'
import type { DollarMode } from '@/engines/projection/summary'
import { breakdownView, type Block, type Breakdown, type Line } from '@/features/firelab/services/breakdownView'
import { tableView } from '@/features/firelab/services/resultsView'
import {
  account,
  contribution,
  expense,
  fixed,
  income,
  loan,
  monthlyExpense,
  percent,
  plan,
  project,
  property,
  rates,
} from './plans'

const month = toMonthIndex

function view(input: PlanDoc, from = '2027-01', to = from, mode: DollarMode = 'future'): Breakdown {
  const result = breakdownView(input, { from: month(from), to: month(to), mode })
  if (!result) throw new Error('No breakdown.')
  return result
}

const pair = ({ label, cents }: Line) => [label, cents]

const rows = (block: Block) =>
  'text' in block ? [block.text] : [pair(block.start), ...block.lines.map(pair), pair(block.end), ...block.notes]

const block = (result: Breakdown, name: string) => rows(result.balances.find((item) => item.name === name)!)

const statement = ({ netWorth }: Breakdown) => ({
  start: pair(netWorth.start),
  moneyIn: netWorth.moneyIn.map(pair),
  moneyOut: netWorth.moneyOut.map(pair),
  remainder: netWorth.remainder && pair(netWorth.remainder),
  end: pair(netWorth.end),
})

const cash = (dollars: number, name = 'Cash') => account('cash', 'cash', dollars, { name })
const pay = income({ id: 'salary', name: 'Pay', amountCents: 500_000, frequency: 'monthly' })

// Pay of $5,000 with 10% saved into a 401(k), half of it matched up to 6%, and $3,800 of spending.
const worked = (inflation = 0) =>
  plan(24, {
    accounts: [cash(5_000), account('work', '401k', 10_000, { name: 'Work plan' })],
    incomes: [pay],
    expenses: [monthlyExpense(3_800)],
    contributions: [contribution('work', { match: { rate: 0.5, upToShare: 0.06 } })],
    assumptions: rates({ inflation }),
  })

describe('a month with savings and a match', () => {
  it('lists net worth from start to end', () => {
    expect(statement(view(worked()))).toEqual({
      start: ['Net worth at the start', 1_500_000],
      moneyIn: [
        ['Pay', 500_000],
        ['Employer adds (Work plan)', 15_000],
      ],
      moneyOut: [['Spending', -380_000]],
      remainder: null,
      end: ['Net worth at the end', 1_635_000],
    })
  })

  it('lists what moved between accounts', () => {
    expect(view(worked()).moved.map(pair)).toEqual([['You add to Work plan', 50_000]])
  })

  it('lists each account, with the match in the account it goes to and in no line named as income', () => {
    const result = view(worked())

    expect(block(result, 'Cash')).toEqual([
      ['Start', 500_000],
      ['Pay', 500_000],
      ['You add to Work plan', -50_000],
      ['Spending', -380_000],
      ['End', 570_000],
    ])
    expect(block(result, 'Work plan')).toEqual([
      ['Start', 1_000_000],
      ['You add', 50_000],
      ['Employer adds', 15_000],
      ['End', 1_065_000],
    ])
  })

  it('has one line for inflation and rounding in each block, only in today’s dollars', () => {
    const result = view(worked(0.03), '2027-01', '2027-01', 'today')

    expect(statement(result)).toMatchObject({
      start: ['Net worth at the start', 1_500_000],
      remainder: ['Inflation and rounding', -4_022],
      end: ['Net worth at the end', 1_630_978],
    })
    expect(block(result, 'Cash').slice(-2)).toEqual([
      ['Inflation and rounding', -1_402],
      ['End', 568_598],
    ])
    expect(block(result, 'Work plan').slice(-2)).toEqual([
      ['Inflation and rounding', -2_620],
      ['End', 1_062_380],
    ])
    expect(JSON.stringify(view(worked(0.03)))).not.toContain('Inflation and rounding')
  })
})

describe('a loan', () => {
  const owing = plan(24, { accounts: [cash(20_000)], loans: [loan()] })

  it('shows interest, payment and what is owed, and only the interest as money out', () => {
    const result = view(owing)

    expect(block(result, 'Loan')).toEqual([
      ['Owed at the start', 1_000_000],
      ['Interest added', 10_000],
      ['Payment', -200_000],
      ['Owed at the end', 810_000],
    ])
    expect(statement(result)).toMatchObject({
      start: ['Net worth at the start', 1_000_000],
      moneyIn: [],
      moneyOut: [['Interest on Loan', -10_000]],
      end: ['Net worth at the end', 990_000],
    })
    expect(result.moved.map(pair)).toEqual([['Paid off on Loan', 190_000]])
    expect(block(result, 'Cash')).toEqual([
      ['Start', 2_000_000],
      ['Payment on Loan', -200_000],
      ['End', 1_800_000],
      '$2,000.00 below the amount you keep in cash ($20,000.00).',
    ])
  })

  it('says only that it is paid off in the months after the last payment', () => {
    expect(block(view(owing, '2027-06'), 'Loan')).toContainEqual(['Owed at the end', 0])
    expect(block(view(owing, '2027-07'), 'Loan')).toEqual(['Paid off in June 2027.'])
    expect(block(view(owing, '2028-01', '2028-12'), 'Loan')).toEqual(['Paid off in June 2027.'])
  })

  it('that nobody owes anything on shows zero, not a payoff month', () => {
    const none = plan(24, { accounts: [cash(100)], loans: [loan({ balanceCents: 0 })] })

    expect(block(view(none), 'Loan')).toEqual([
      ['Owed at the start', 0],
      ['Owed at the end', 0],
    ])
  })

  it('says how much of a payment was not covered, outside the sum', () => {
    const short = plan(24, { accounts: [cash(300)], loans: [loan({ balanceCents: 40_000, paymentCents: 40_000 })] })

    expect(block(view(short), 'Loan')).toEqual([
      ['Owed at the start', 40_000],
      ['Interest added', 400],
      ['Payment', -30_000],
      ['Owed at the end', 10_400],
      '$100.00 of the payment was not covered.',
    ])
  })
})

describe('spending and cash', () => {
  it('lists spending in full, then adds back what nobody covered', () => {
    const result = view(plan(12, { accounts: [cash(1_000)], expenses: [monthlyExpense(1_200)] }))

    expect(statement(result)).toMatchObject({
      moneyOut: [
        ['Spending', -120_000],
        ['Spending not covered, so not paid', 20_000],
      ],
      end: ['Net worth at the end', 0],
    })
    expect(block(result, 'Cash')).toEqual([
      ['Start', 100_000],
      ['Spending', -100_000],
      ['End', 0],
      '$1,000.00 below the amount you keep in cash ($1,000.00).',
    ])
  })

  it('names the other account that spending was taken from', () => {
    const input = plan(12, {
      accounts: [cash(500), account('b', 'brokerage', 10_000, { name: 'Brokerage' })],
      expenses: [monthlyExpense(800)],
    })

    expect(view(input).moved.map(pair)).toEqual([['Taken from Brokerage to cover spending', 30_000]])
  })

  it('says how much refilled cash and how far below the amount to keep it is', () => {
    const input = plan(12, {
      accounts: [cash(4_000)],
      incomes: [income({ amountCents: 100_000, frequency: 'monthly' })],
      expenses: [monthlyExpense(700)],
      cashToKeep: { value: 500_000, source: 'entered' },
    })

    expect(block(view(input), 'Cash').slice(-3)).toEqual([
      ['End', 430_000],
      'Of what was left over, $300.00 stayed to refill cash.',
      '$700.00 below the amount you keep in cash ($5,000.00).',
    ])
    // In May the cash already holds $5,200, so nothing is missing and nothing refills it.
    expect(block(view(input, '2027-05'), 'Cash').at(-1)).toEqual(['End', 550_000])
  })

  it('shows the difference in today’s dollars between the two figures on screen', () => {
    const input = plan(12, {
      accounts: [cash(4_000)],
      cashToKeep: { value: 500_000, source: 'entered' },
      assumptions: rates({ inflation: 0.03 }),
    })

    // $4,000 read at the end of January is $3,990.16 in January dollars.
    expect(block(view(input, '2027-01', '2027-01', 'today'), 'Cash').at(-1)).toBe(
      '$1,009.84 below the amount you keep in cash ($5,000.00).',
    )
  })
})

describe('every kind of money', () => {
  const input = plan(24, {
    accounts: [
      cash(10_000),
      account('b', 'brokerage', 30_000, { name: 'Brokerage', annualFee: 0.012 }),
      account('w', '401k', 50_000, { name: 'Work plan' }),
    ],
    incomes: [pay],
    expenses: [monthlyExpense(2_000)],
    properties: [property({ name: 'House' })],
    loans: [loan({ name: 'Mortgage', balanceCents: 30_000_000, annualRate: 0.065, paymentCents: 190_000 })],
    contributions: [contribution('b', { from: 'leftover', amount: fixed(100) }), contribution('w')],
    leftover: { to: 'account', accountId: 'b' },
    assumptions: rates({ investmentReturn: 0.06 }),
  })

  it('names each account, property and loan', () => {
    const result = view(input)

    expect(result.netWorth.moneyIn.map(({ label }) => label)).toEqual(['Pay', 'Growth', 'Change in property value'])
    expect(result.netWorth.moneyOut.map(({ label }) => label)).toEqual(['Spending', 'Interest on Mortgage', 'Fees'])
    expect(result.moved.map(({ label }) => label)).toEqual([
      'You add to Brokerage',
      'You add to Work plan',
      'Leftover cash to Brokerage',
      'Paid off on Mortgage',
    ])
    expect(result.balances.map(({ name }) => name)).toEqual(['Cash', 'Brokerage', 'Work plan', 'House', 'Mortgage'])
    expect(block(result, 'House').map((row) => row[0])).toEqual(['Start', 'Change in value', 'End'])
    expect(block(result, 'Brokerage').map((row) => row[0])).toEqual([
      'Start',
      'You add',
      'Leftover cash',
      'Growth',
      'Fees',
      'End',
    ])
  })

  it('gives nothing for a month the plan does not have', () => {
    expect(breakdownView(input, { from: month('2026-12'), to: month('2026-12'), mode: 'future' })).toBeNull()
    expect(breakdownView(input, { from: month('2029-01'), to: month('2029-01'), mode: 'future' })).toBeNull()
  })
})

/** Every line of a breakdown under the block it stands in. */
function byBlock(result: Breakdown): Map<string, number> {
  const found = new Map<string, number>()
  const add = (where: string, { label, cents }: Line) =>
    found.set(`${where} / ${label}`, (found.get(`${where} / ${label}`) ?? 0) + cents)
  for (const line of [...result.netWorth.moneyIn, ...result.netWorth.moneyOut]) add('net', line)
  for (const line of result.moved) add('moved', line)
  for (const item of result.balances) if (!('text' in item)) item.lines.forEach((line) => add(item.name, line))
  return found
}

describe('a year', () => {
  const input = plan(30, {
    startMonth: '2027-03',
    accounts: [cash(5_000), account('w', '401k', 10_000, { name: 'Work plan' })],
    incomes: [income({ id: 'salary', name: 'Pay', amountCents: 6_000_100, frequency: 'yearly' })],
    expenses: [monthlyExpense(3_000)],
    loans: [loan()],
    properties: [property()],
    contributions: [contribution('w', { amount: percent(0.07), match: { rate: 1, upToShare: null } })],
    assumptions: rates({ inflation: 0.03, investmentReturn: 0.07, investmentFee: 0.005 }),
  })
  const months = Array.from({ length: 10 }, (_, index) => toMonthKey(month('2027-03') + index))

  it.each(['future', 'today'] as const)('has the sum of its months in every line, in %s dollars', (mode) => {
    const year = view(input, '2027-03', '2027-12', mode)
    const each = months.map((key) => view(input, key, key, mode))
    const summed = new Map<string, number>()
    for (const [key, cents] of each.flatMap((result) => [...byBlock(result)])) {
      summed.set(key, (summed.get(key) ?? 0) + cents)
    }
    // In today's dollars each month is rounded on its own, and the year once.
    const allowed = mode === 'future' ? 0 : months.length

    for (const [key, cents] of byBlock(year)) {
      if (key.endsWith('Inflation and rounding')) continue
      expect(Math.abs(cents - summed.get(key)!), key).toBeLessThanOrEqual(allowed)
    }
    expect(year.netWorth.start).toEqual(each[0]!.netWorth.start)
    expect(year.netWorth.end).toEqual(each.at(-1)!.netWorth.end)
  })
})

const cents = (max: number) => fc.oneof(fc.constant(0), fc.integer({ min: 1, max }))
const rate = (min: number, max: number) => fc.double({ min, max, noNaN: true })

const randomPlan: fc.Arbitrary<PlanDoc> = fc
  .record({
    startMonth: fc.integer({ min: 0, max: 11 }),
    months: fc.integer({ min: 1, max: 48 }),
    balances: fc.tuple(cents(2_000_000), cents(5_000_000), cents(5_000_000)),
    incomes: fc.array(fc.record({ amountCents: cents(1_500_000), frequency: fc.constantFrom('monthly', 'yearly') }), {
      maxLength: 2,
    }),
    expenses: fc.array(fc.record({ amountCents: cents(900_000), frequency: fc.constantFrom('monthly', 'weekly') }), {
      maxLength: 3,
    }),
    loans: fc.array(
      fc.record({ balanceCents: cents(3_000_000), annualRate: rate(0, 0.5), paymentCents: cents(400_000) }),
      { maxLength: 2 },
    ),
    values: fc.array(fc.record({ valueCents: cents(50_000_000), rate: rate(-0.5, 0.15) }), { maxLength: 2 }),
    share: rate(0, 1),
    match: fc.option(fc.record({ rate: rate(0, 2), upToShare: fc.option(rate(0, 1), { nil: null }) }), { nil: null }),
    set: fc.integer({ min: 0, max: 2_000 }),
    leftover: fc.constantFrom(null, 'b', 'w'),
    keep: cents(3_000_000),
    inflation: rate(-0.1, 0.3),
    investmentReturn: rate(-0.5, 0.5),
    cashReturn: rate(-0.5, 0.2),
    fee: rate(0, 0.1),
  })
  .map((parts) =>
    plan(parts.months + 12, {
      startMonth: toMonthKey(month('2027-01') + parts.startMonth),
      accounts: [
        account('cash', 'cash', 0, { openingCents: parts.balances[0] }),
        account('b', 'brokerage', 0, { openingCents: parts.balances[1] }),
        account('w', '401k', 0, { openingCents: parts.balances[2] }),
      ],
      incomes: parts.incomes.map((item, index) =>
        income({ ...item, id: index ? `income-${index}` : 'salary', name: `Income ${index}` }),
      ),
      expenses: parts.expenses.map((item, index) => expense({ ...item, id: `e${index}`, name: `Expense ${index}` })),
      loans: parts.loans.map((item, index) => loan({ ...item, id: `l${index}`, name: `Loan ${index}` })),
      properties: parts.values.map(({ valueCents, rate }, index) =>
        property({ id: `p${index}`, name: `Property ${index}`, valueCents, change: { kind: 'custom', rate } }),
      ),
      cashToKeep: { value: parts.keep, source: 'entered' },
      contributions: [
        contribution('w', { amount: percent(parts.share), match: parts.match }),
        contribution('b', { from: 'leftover', amount: fixed(parts.set) }),
      ],
      leftover: parts.leftover === null ? null : { to: 'account', accountId: parts.leftover },
      assumptions: rates({
        inflation: parts.inflation,
        investmentReturn: parts.investmentReturn,
        cashReturn: parts.cashReturn,
        investmentFee: parts.fee,
      }),
    }),
  )

const total = (lines: Line[]) => lines.reduce((sum, line) => sum + line.cents, 0)

describe('random plans', () => {
  it.each(['future', 'today'] as const)(
    'add up to the cent in every block of every month and year, in %s dollars',
    async (mode) => {
      await fc.assert(
        fc.property(randomPlan, (input) => {
          const table = tableView(project(input), mode)
          const spans = table.years.flatMap((year) => [
            { row: year, from: year.months[0]!.key, to: year.months.at(-1)!.key },
            ...year.months.map((row) => ({ row, from: row.key, to: row.key })),
          ])

          for (const { row, from, to } of spans) {
            const result = view(input, from, to, mode)
            const { start, moneyIn, moneyOut, remainder, end } = result.netWorth
            expect(start.cents + total([...moneyIn, ...moneyOut]) + (remainder?.cents ?? 0)).toBe(end.cents)
            // The table rounds the same figure to the dollar.
            expect(Math.abs(end.cents - 100 * Number(row.netWorth.replace(/[$,]/g, '')))).toBeLessThanOrEqual(50)

            for (const item of result.balances) {
              if ('text' in item) continue
              expect(item.start.cents + total(item.lines), item.name).toBe(item.end.cents)
              for (const line of item.lines) expect(line.cents).not.toBe(0)
            }
            if (mode === 'future') {
              expect(remainder).toBeNull()
              expect(JSON.stringify(result)).not.toContain('Inflation and rounding')
              const ends = result.balances.map((item) =>
                'text' in item ? 0 : item.end.label === 'Owed at the end' ? -item.end.cents : item.end.cents,
              )
              expect(ends.reduce((sum, value) => sum + value, 0)).toBe(end.cents)
            }
          }
        }),
        { numRuns: 200 },
      )
    },
    60_000,
  )
})
