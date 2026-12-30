import { describe, expect, it } from 'vitest'
import { rollUpYears, type DollarMode } from '@/engines/projection/summary'
import { chartView } from '@/features/firelab/services/chartView'
import { tableView } from '@/features/firelab/services/resultsView'
import { account, loan, member, monthlyExpense, plan, project, property, rates, starter, yearlySalary } from './plans'

const MODES: DollarMode[] = ['today', 'future']
const VERDICT = 'The verdict.'

// Born January 1960, retiring at 67, with $24,000 in cash and $12,000 of yearly spending.
const short = starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })
// A saver with both kinds of account, so that every figure moves.
const saver = starter({
  birthMonth: '1992-01',
  retirementAge: 60,
  cashCents: 2_000_000,
  investmentCents: 10_000_000,
  yearlyIncomeCents: 6_000_000,
  yearlySpendingCents: 3_600_000,
})

const view = (input = short, mode: DollarMode = 'today') => chartView(input, project(input), mode, VERDICT)

describe('what the chart draws', () => {
  it('stacks investments under cash, with net worth over them', () => {
    expect(view()?.series.map(({ type, name }) => [type, name])).toEqual([
      ['investments', 'Investments'],
      ['cash', 'Cash'],
      ['netWorth', 'Net worth'],
    ])
  })

  // A 401(k), a brokerage account, a home and a loan beside the cash.
  const everything = plan(24, {
    accounts: [account('cash', 'cash', 1_000), account('work', '401k', 50_000), account('broker', 'brokerage', 20_000)],
    properties: [property()],
    loans: [loan({ balanceCents: 2_000_000, paymentCents: 0, annualRate: 0 })],
    assumptions: rates({ investmentReturn: 0.05, inflation: 0.03 }),
  })

  it.each(MODES)('adds up to the net worth of the table in every month, in %s dollars', (mode) => {
    for (const input of [saver, everything]) {
      const months = rollUpYears(project(input), mode).flatMap((year) => year.months)
      const chart = view(input, mode)!
      const net = chart.series.at(-1)!

      expect(chart.monthLabels).toHaveLength(months.length)
      for (const [index, row] of months.entries()) {
        const parts = chart.series.slice(0, -1).reduce((sum, series) => sum + series.values[index]!, 0)
        expect(net.values[index]).toBe(row.netWorthCents / 100)
        expect(parts).toBeCloseTo(row.netWorthCents / 100, 6)
      }
    }
  })

  it('draws retirement accounts apart, property over cash and debts below zero', () => {
    const chart = view(everything, 'future')!

    expect(chart.series.map(({ name }) => name)).toEqual([
      'Investments',
      'Retirement accounts',
      'Cash',
      'Property',
      'Debts',
      'Net worth',
    ])
    const [investments, retirement, cash, home, debts] = chart.series.map((series) => series.values[0]!)
    expect([cash, debts]).toEqual([1_000, -20_000])
    expect(investments).toBeGreaterThan(20_000)
    expect(investments).toBeLessThan(21_000)
    expect(retirement).toBeGreaterThan(50_000)
    expect(home).toBeGreaterThan(400_000)
  })

  it('keeps a series for something the plan has that is worth nothing, without a negative zero', () => {
    const input = plan(2, {
      accounts: [account('cash', 'cash', 1), account('work', '401k', 0)],
      properties: [property({ valueCents: 0 })],
      loans: [loan({ balanceCents: 0 })],
    })
    const chart = view(input, 'today')!

    expect(chart.series.map((series) => series.type)).toEqual(['retirement', 'cash', 'property', 'debts', 'netWorth'])
    expect(chart.series[3]!.values).toEqual([0, 0])
    expect(Object.is(chart.series[3]!.values[0], 0)).toBe(true)
    expect(chart.tooltip(0)!.rows.find((row) => row.label === 'Debts')!.value).toBe('$0')
  })

  it('makes one series of two accounts of one type', () => {
    const accounts = [
      account('cash', 'cash', 100),
      account('a', 'investment', 1_000),
      account('b', 'investment', 2_000),
    ]
    const chart = view(plan(2, { accounts }), 'future')!

    expect(chart.series.map((series) => series.values)).toEqual([
      [3_000, 3_000],
      [100, 100],
      [3_100, 3_100],
    ])
  })

  it('has only cash and net worth for a plan of cash alone', () => {
    expect(view(plan(2, { accounts: [account('cash', 'cash', 100)] }))?.series.map((s) => s.name)).toEqual([
      'Cash',
      'Net worth',
    ])
  })

  it('labels every month', () => {
    const chart = view()!

    expect([chart.monthLabels[0], chart.monthLabels[1], chart.monthLabels.at(-1)]).toEqual([
      'Jan 2027',
      'Feb 2027',
      'Dec 2054',
    ])
  })
})

describe('the marks', () => {
  it('put retirement in the first month and the shortfall in December 2028', () => {
    const chart = view()!

    expect(chart.shortfallIndex).toBe(23)
    expect(chart.retirementIndex).toBe(0)
    expect(chart.monthLabels[chart.shortfallIndex!]).toBe('Dec 2028')
  })

  it('mark no shortfall when nothing runs short', () => {
    expect(view(starter({ cashCents: 2_400_000 }))!.shortfallIndex).toBeNull()
  })

  it.each([
    ['before the plan starts', member('1950-01', 65, 90)],
    ['after the plan ends', member('1933-01', 100, 95)],
  ])('leave out a retirement %s', (_, who) => {
    const input = plan(12, { members: [who], expenses: [monthlyExpense(1)] })

    expect(view(input)!.retirementIndex).toBeNull()
  })

  it('put a retirement inside the plan at its month', () => {
    const input = plan(24, { members: [member('1967-03', 60, 62)], incomes: [yearlySalary(1_000)] })

    expect(view(input)!.retirementIndex).toBe(2)
  })
})

describe('the words around the chart', () => {
  it.each([
    ['today', "Net worth, before tax, in today's dollars"],
    ['future', 'Net worth, before tax, in future dollars'],
  ] as const)('head it with the kind of dollars: %s', (mode, heading) => {
    expect(view(short, mode)?.heading).toBe(heading)
  })

  it('label it with the years, the verdict, where each series ends and the table', () => {
    expect(view()?.ariaLabel).toBe(
      'Net worth by month, 2027 to 2054. The verdict. In December 2054: Investments $0, Cash $0, Net worth $0. The table below lists the values.',
    )
  })

  it.each(MODES)('give in a tooltip the same figures as the table, in %s dollars', (mode) => {
    for (const input of [short, saver]) {
      const projection = project(input)
      const chart = view(input, mode)!
      const rows = tableView(projection, mode).years.flatMap((year) => year.months)

      for (const [index, row] of rows.entries()) {
        const expected = [
          ['Investments', row.investments],
          ['Cash', row.cash],
          ['Net worth', row.netWorth],
          ...(row.shortfall === null ? [] : [['Shortfall', row.shortfall]]),
        ]
        expect(chart.tooltip(index)!.rows.map(({ label, value }) => [label, value])).toEqual(expected)
      }
    }
  })

  it('give a debt in a tooltip as a negative amount', () => {
    const input = plan(2, {
      accounts: [account('cash', 'cash', 1_000)],
      loans: [loan({ balanceCents: 1_400_000, paymentCents: 0, annualRate: 0 })],
    })

    expect(view(input, 'future')!.tooltip(0)!.rows).toEqual([
      { label: 'Cash', value: '$1,000' },
      { label: 'Debts', value: '-$14,000' },
      { label: 'Net worth', value: '-$13,000' },
    ])
  })

  it('title a tooltip with the month and the age in it', () => {
    const chart = view()!

    expect(chart.tooltip(0)!.title).toBe('January 2027 · age\u00a067')
    expect(chart.tooltip(23)!.title).toBe('December 2028 · age\u00a068')
    expect(chart.tooltip(chart.monthLabels.length)).toBeNull()
  })
})

describe('with nothing entered', () => {
  it('is no chart', () => {
    expect(view(starter({}))).toBeNull()
  })

  it('but a plan of zero returns with a balance has one', () => {
    expect(view(plan(2, { accounts: [account('cash', 'cash', 1)], assumptions: rates({}) }))).not.toBeNull()
  })
})
