import { ageAt } from '@/domain/months'
import type { Projection } from './simulate'

export type DollarMode = 'today' | 'future'

/**
 * The least a month can be short before it is shown. Splitting a yearly amount into months can leave income a cent
 * below spending, and that is not money running short. The projection itself records every cent.
 */
export const SHOWN_SHORTFALL_CENTS = 50

type Month = Projection['months'][number]

const shownShortfall = (m: Month) => (m.shortfallCents >= SHOWN_SHORTFALL_CENTS ? m.shortfallCents : 0)

export type ProjectionSummary = {
  firstShortfallMonth: number | null
  shortfallAge: number | null
  /** Not rounded in today's dollars, so each figure is rounded once, when shown. */
  shortfallCents: number
  finalNetWorthCents: number
  endAge: number
}

export type MonthRow = {
  month: number
  incomeCents: number
  spendingCents: number
  /** Income less spending, which may be negative. */
  leftOverCents: number
  shortfallCents: number
  growthAfterFeesCents: number
  cashCents: number
  investmentCents: number
  netWorthCents: number
}

export type YearRow = Omit<MonthRow, 'month'> & {
  year: number
  firstMonth: number
  monthCount: number
  months: MonthRow[]
}

/** What to divide by. Flows happen at the start of the month. Growth, fees and balances are read at its end. */
export const divisors = (m: Month, mode: DollarMode) =>
  mode === 'today' ? { flow: m.flowIndex, balance: m.balanceIndex } : { flow: 1, balance: 1 }

/** One row per calendar year. Nothing is rounded here, so each figure is rounded once, when shown. */
export function rollUpYears(p: Projection, mode: DollarMode): YearRow[] {
  const isCash = p.accounts.map((account) => account.type === 'cash')
  const years: YearRow[] = []

  for (const m of p.months) {
    const { flow, balance } = divisors(m, mode)
    const cash = m.closingCents.reduce((sum, cents, index) => (isCash[index] ? sum + cents : sum), 0)
    const row: MonthRow = {
      month: m.month,
      incomeCents: m.incomeCents / flow,
      spendingCents: m.spendingCents / flow,
      leftOverCents: (m.incomeCents - m.spendingCents) / flow,
      shortfallCents: shownShortfall(m) / flow,
      growthAfterFeesCents: (m.growthCents - m.feeCents) / balance,
      cashCents: cash / balance,
      investmentCents: (m.netWorthCents - cash) / balance,
      netWorthCents: m.netWorthCents / balance,
    }

    const year = Math.floor(m.month / 12)
    let current = years.at(-1)
    if (current?.year !== year) {
      const { month, ...first } = row
      current = { ...first, year, firstMonth: month, monthCount: 1, months: [row] }
      years.push(current)
      continue
    }
    current.monthCount++
    current.months.push(row)
    current.incomeCents += row.incomeCents
    current.spendingCents += row.spendingCents
    current.leftOverCents += row.leftOverCents
    current.shortfallCents += row.shortfallCents
    current.growthAfterFeesCents += row.growthAfterFeesCents
    // Balances are those at the end of the last month.
    current.cashCents = row.cashCents
    current.investmentCents = row.investmentCents
    current.netWorthCents = row.netWorthCents
  }
  return years
}

export function summarizeProjection(p: Projection, mode: DollarMode): ProjectionSummary {
  const last = p.months[p.months.length - 1]!
  const firstShortfallMonth = p.months.find((m) => shownShortfall(m) > 0)?.month ?? null
  return {
    firstShortfallMonth,
    shortfallAge: firstShortfallMonth === null ? null : ageAt(p.birthMonth, firstShortfallMonth),
    shortfallCents: p.months.reduce((sum, m) => sum + shownShortfall(m) / divisors(m, mode).flow, 0),
    finalNetWorthCents: last.netWorthCents / divisors(last, mode).balance,
    endAge: ageAt(p.birthMonth, p.endMonth),
  }
}
