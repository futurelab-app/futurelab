import { describe, expect, it } from 'vitest'
import { rollUpYears, type DollarMode } from '@/engines/projection/summary'
import { chartView } from '@/features/firelab/services/chartView'
import { tableView } from '@/features/firelab/services/resultsView'
import { account, member, monthlyExpense, plan, project, rates, starter, yearlySalary } from './plans'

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
  it('stacks investments under cash', () => {
    expect(view()?.series.map(({ type, name }) => [type, name])).toEqual([
      ['investment', 'Investments'],
      ['cash', 'Cash'],
    ])
  })

  it.each(MODES)('adds up to the net worth of the table in every month, in %s dollars', (mode) => {
    const months = rollUpYears(project(saver), mode).flatMap((year) => year.months)
    const chart = view(saver, mode)!

    expect(chart.monthLabels).toHaveLength(months.length)
    for (const [index, row] of months.entries()) {
      const stacked = chart.series.reduce((sum, series) => sum + series.values[index]!, 0)
      expect(stacked).toBeCloseTo(row.netWorthCents / 100, 6)
    }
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
    ])
  })

  it('has no series for a type of account that the plan does not have', () => {
    expect(view(plan(2, { accounts: [account('cash', 'cash', 100)] }))?.series.map((s) => s.type)).toEqual(['cash'])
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

  it('label it with the first and last year, the verdict and the table', () => {
    expect(view()?.ariaLabel).toBe('Net worth by month, 2027 to 2054. The verdict. The table below lists the values.')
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
