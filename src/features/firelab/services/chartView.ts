import { ageAt } from '@/domain/months'
import type { Account, PlanDoc } from '@/domain/plan'
import type { Projection } from '@/engines/projection/simulate'
import { divisors, rollUpYears, summarizeProjection, type DollarMode } from '@/engines/projection/summary'
import { formatMoney, formatMonth, formatShortMonth } from '@/shared/format'
import { age, nothingEntered } from './resultsView'

export type ChartSeries = {
  type: Account['type']
  name: string
  /** Dollars at the end of each month. */
  values: number[]
}

export type ChartView = {
  heading: string
  ariaLabel: string
  monthLabels: string[]
  /** Bottom of the stack first. Together they make net worth. */
  series: ChartSeries[]
  /** Positions in monthLabels, or null when the month is outside the plan. */
  retirementIndex: number | null
  shortfallIndex: number | null
  /** Null for a month past the end: the chart can still ask for one after a change made the plan shorter. */
  tooltip(index: number): { title: string; rows: { label: string; value: string }[] } | null
}

// One series for each type of account. The lowest layer is at the bottom of the stack.
const TYPES: Record<Account['type'], { name: string; layer: number }> = {
  investment: { name: 'Investments', layer: 0 },
  cash: { name: 'Cash', layer: 1 },
}

export const chartHeading = (mode: DollarMode) =>
  `Net worth, before tax, in ${mode === 'today' ? "today's" : 'future'} dollars`

/** What the chart draws, or null with nothing entered. */
export function chartView(plan: PlanDoc, projection: Projection, mode: DollarMode, verdict: string): ChartView | null {
  if (nothingEntered(plan)) return null

  const { months, accounts, startMonth, endMonth } = projection
  // The same rows as the table, so that the two cannot disagree.
  const rows = rollUpYears(projection, mode).flatMap((year) => year.months)
  const series = [...new Set(accounts.map((account) => account.type))]
    .sort((a, b) => TYPES[a].layer - TYPES[b].layer)
    .map((type) => ({
      type,
      name: TYPES[type].name,
      cents: months.map((month) => {
        const total = month.closingCents.reduce(
          (sum, cents, index) => (accounts[index]!.type === type ? sum + cents : sum),
          0,
        )
        return total / divisors(month, mode).balance
      }),
    }))
  const indexOf = (month: number | null) =>
    month === null || month < startMonth || month >= endMonth ? null : month - startMonth
  const year = (month: number) => Math.floor(month / 12)

  return {
    heading: chartHeading(mode),
    ariaLabel: `Net worth by month, ${year(startMonth)} to ${year(endMonth - 1)}. ${verdict} The table below lists the values.`,
    monthLabels: rows.map((row) => formatShortMonth(row.month)),
    series: series.map(({ type, name, cents }) => ({ type, name, values: cents.map((value) => value / 100) })),
    retirementIndex: indexOf(projection.retirementMonth),
    shortfallIndex: indexOf(summarizeProjection(projection, mode).firstShortfallMonth),
    tooltip(index) {
      const row = rows[index]
      if (!row) return null
      const figures = [
        ...series.map(({ name, cents }) => ({ label: name, value: formatMoney(cents[index]!) })),
        { label: 'Net worth', value: formatMoney(row.netWorthCents) },
      ]
      if (row.shortfallCents > 0) figures.push({ label: 'Shortfall', value: formatMoney(row.shortfallCents) })
      return { title: `${formatMonth(row.month)} · ${age(ageAt(projection.birthMonth, row.month))}`, rows: figures }
    },
  }
}
