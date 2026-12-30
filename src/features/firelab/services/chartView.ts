import { accountType, type ChartGroup } from '@/domain/accountTypes'
import { ageAt } from '@/domain/months'
import type { PlanDoc } from '@/domain/plan'
import type { Projection } from '@/engines/projection/simulate'
import { rollUpYears, summarizeProjection, type DollarMode, type MonthRow } from '@/engines/projection/summary'
import { formatMoney, formatMonth, formatShortMonth } from '@/shared/format'
import { age, nothingEntered } from './resultsView'

export type SeriesType = 'investments' | 'retirement' | 'cash' | 'property' | 'debts' | 'netWorth'

export type ChartSeries = {
  type: SeriesType
  name: string
  /** Dollars at the end of each month. Debts are below zero. */
  values: number[]
}

export type ChartView = {
  heading: string
  ariaLabel: string
  monthLabels: string[]
  /** Bottom of the stack first, then debts, then net worth, which the others add up to. */
  series: ChartSeries[]
  /** Positions in monthLabels, or null when the month is outside the plan. */
  retirementIndex: number | null
  shortfallIndex: number | null
  /** Null for a month past the end: the chart can still ask for one after a change made the plan shorter. */
  tooltip(index: number): { title: string; rows: { label: string; value: string }[] } | null
}

const holds = (group: ChartGroup) => (projection: Projection) =>
  projection.accounts.some((account) => accountType(account.type).chartGroup === group)

// In the order of the legend. A series is there when the plan holds such a thing, whatever its value.
const SERIES: {
  type: SeriesType
  name: string
  present(projection: Projection): boolean
  cents(row: MonthRow): number
}[] = [
  {
    type: 'investments',
    name: 'Investments',
    present: holds('investments'),
    cents: (row) => row.investmentCents - row.retirementCents,
  },
  {
    type: 'retirement',
    name: 'Retirement accounts',
    present: holds('retirement'),
    cents: (row) => row.retirementCents,
  },
  { type: 'cash', name: 'Cash', present: holds('cash'), cents: (row) => row.cashCents },
  {
    type: 'property',
    name: 'Property',
    present: (projection) => projection.properties.length > 0,
    cents: (row) => row.propertyCents,
  },
  // 0 - x, so that nothing owed is never negative zero.
  {
    type: 'debts',
    name: 'Debts',
    present: (projection) => projection.loans.length > 0,
    cents: (row) => 0 - row.owedCents,
  },
  { type: 'netWorth', name: 'Net worth', present: () => true, cents: (row) => row.netWorthCents },
]

export const chartHeading = (mode: DollarMode) =>
  `Net worth, before tax, in ${mode === 'today' ? "today's" : 'future'} dollars`

/** What the chart draws, or null with nothing entered. */
export function chartView(plan: PlanDoc, projection: Projection, mode: DollarMode, verdict: string): ChartView | null {
  if (nothingEntered(plan)) return null

  const { startMonth, endMonth } = projection
  // The same rows as the table, so that the two cannot disagree.
  const rows = rollUpYears(projection, mode).flatMap((year) => year.months)
  const series = SERIES.filter((one) => one.present(projection))
  const figures = (row: MonthRow) => series.map(({ name, cents }) => ({ label: name, value: formatMoney(cents(row)) }))
  const last = rows.at(-1)!
  const atEnd = figures(last).map(({ label, value }) => `${label} ${value}`)
  const indexOf = (month: number | null) =>
    month === null || month < startMonth || month >= endMonth ? null : month - startMonth
  const year = (month: number) => Math.floor(month / 12)

  return {
    heading: chartHeading(mode),
    ariaLabel: `Net worth by month, ${year(startMonth)} to ${year(endMonth - 1)}. ${verdict} In ${formatMonth(last.month)}: ${atEnd.join(', ')}. The table below lists the values.`,
    monthLabels: rows.map((row) => formatShortMonth(row.month)),
    series: series.map(({ type, name, cents }) => ({ type, name, values: rows.map((row) => cents(row) / 100) })),
    retirementIndex: indexOf(projection.retirementMonth),
    shortfallIndex: indexOf(summarizeProjection(projection, mode).firstShortfallMonth),
    tooltip(index) {
      const row = rows[index]
      if (!row) return null
      const listed = figures(row)
      if (row.shortfallCents > 0) listed.push({ label: 'Shortfall', value: formatMoney(row.shortfallCents) })
      return { title: `${formatMonth(row.month)} · ${age(ageAt(projection.birthMonth, row.month))}`, rows: listed }
    },
  }
}
