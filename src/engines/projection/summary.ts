import { accountType, isCash } from '@/domain/accountTypes'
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
  /** What is left at the end in the accounts that spending may draw on. */
  leftAtEndCents: number
  endAge: number
}

export type MonthRow = {
  month: number
  incomeCents: number
  matchCents: number
  loanPaymentCents: number
  spendingCents: number
  savedCents: number
  /** Income less spending, loan payments and savings, which may be negative. */
  leftOverCents: number
  shortfallCents: number
  growthAfterFeesCents: number
  cashCents: number
  /** Every account that is not cash. */
  investmentCents: number
  /** The part of the investments that is in retirement accounts. */
  retirementCents: number
  propertyCents: number
  owedCents: number
  netWorthCents: number
}

/** The figures of a row that add up over a year, and those that are balances at its end. */
const FLOWS = [
  'incomeCents',
  'matchCents',
  'loanPaymentCents',
  'spendingCents',
  'savedCents',
  'leftOverCents',
  'shortfallCents',
  'growthAfterFeesCents',
] as const
const BALANCES = [
  'cashCents',
  'investmentCents',
  'retirementCents',
  'propertyCents',
  'owedCents',
  'netWorthCents',
] as const

export type YearRow = Omit<MonthRow, 'month'> & {
  year: number
  firstMonth: number
  monthCount: number
  months: MonthRow[]
}

/**
 * What to divide by. Flows, which include loan payments, interest and savings, happen at the start of the month.
 * Growth, fees, changes in value and balances are read at its end.
 */
export const divisors = (m: Month, mode: DollarMode) =>
  mode === 'today' ? { flow: m.flowIndex, balance: m.balanceIndex } : { flow: 1, balance: 1 }

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const yearOf = (month: number) => Math.floor(month / 12)

/** One row per calendar year. Nothing is rounded here, so each figure is rounded once, when shown. */
export function rollUpYears(p: Projection, mode: DollarMode): YearRow[] {
  const cashAccounts = p.accounts.map(isCash)
  const retirementAccounts = p.accounts.map((account) => accountType(account.type).chartGroup === 'retirement')
  const years: YearRow[] = []

  for (const m of p.months) {
    const { flow, balance } = divisors(m, mode)
    const cash = sum(m.closingCents.filter((_, index) => cashAccounts[index]))
    const row: MonthRow = {
      month: m.month,
      incomeCents: m.incomeCents / flow,
      matchCents: m.matchCents / flow,
      loanPaymentCents: m.loanPaymentCents / flow,
      spendingCents: m.spendingCents / flow,
      savedCents: m.savedCents / flow,
      leftOverCents: (m.incomeCents - m.spendingCents - m.loanPaymentCents - m.savedCents) / flow,
      shortfallCents: shownShortfall(m) / flow,
      growthAfterFeesCents: (m.growthCents - m.feeCents) / balance,
      cashCents: cash / balance,
      investmentCents: (sum(m.closingCents) - cash) / balance,
      retirementCents: sum(m.closingCents.filter((_, index) => retirementAccounts[index])) / balance,
      propertyCents: sum(m.propertyCents) / balance,
      owedCents: sum(m.owedCents) / balance,
      netWorthCents: m.netWorthCents / balance,
    }

    const year = yearOf(m.month)
    let current = years.at(-1)
    if (current?.year !== year) {
      const { month, ...first } = row
      current = { ...first, year, firstMonth: month, monthCount: 1, months: [row] }
      years.push(current)
      continue
    }
    current.monthCount++
    current.months.push(row)
    for (const key of FLOWS) current[key] += row[key]
    // Balances are those at the end of the last month.
    for (const key of BALANCES) current[key] = row[key]
  }
  return years
}

export function summarizeProjection(p: Projection, mode: DollarMode): ProjectionSummary {
  const last = p.months[p.months.length - 1]!
  const firstShortfallMonth = p.months.find((m) => shownShortfall(m) > 0)?.month ?? null
  const spendableCents = last.closingCents.reduce(
    (sum, cents, index) => (accountType(p.accounts[index]!.type).spendable ? sum + cents : sum),
    0,
  )
  return {
    firstShortfallMonth,
    shortfallAge: firstShortfallMonth === null ? null : ageAt(p.birthMonth, firstShortfallMonth),
    shortfallCents: p.months.reduce((sum, m) => sum + shownShortfall(m) / divisors(m, mode).flow, 0),
    finalNetWorthCents: last.netWorthCents / divisors(last, mode).balance,
    leftAtEndCents: spendableCents / divisors(last, mode).balance,
    endAge: ageAt(p.birthMonth, p.endMonth),
  }
}

export type LeftOverYear = {
  year: number
  firstMonth: number
  monthCount: number
  /** The year's "Left over", as in its yearly row. */
  leftOverCents: number
  /** What is still left after refilling cash and all savings. */
  restCents: number
}

/**
 * The year used to ask where leftover money goes: the first full calendar year with money still left after refilling
 * cash and all savings, else a partial one. It is picked from future dollars, so both kinds name the same year.
 */
export function leftOverYear(p: Projection, mode: DollarMode): LeftOverYear | null {
  const monthsOf = (year: number) => p.months.filter((m) => yearOf(m.month) === year)
  const hasRest = ({ year }: YearRow) => sum(monthsOf(year).map((m) => m.restCents)) >= SHOWN_SHORTFALL_CENTS
  const rows = rollUpYears(p, mode)
  const row = rows.find((r) => r.monthCount === 12 && hasRest(r)) ?? rows.find(hasRest)
  if (!row) return null

  const { year, firstMonth, monthCount, leftOverCents } = row
  const restCents = sum(monthsOf(year).map((m) => m.restCents / divisors(m, mode).flow))
  return { year, firstMonth, monthCount, leftOverCents, restCents }
}

export type PaycheckWarning = { month: number; year: number; cents: number }

/** What spending and loan payments took beyond pay less the savings from it. Negative when pay covered them. */
const beyondPay = (m: Month) =>
  m.spendingCents + m.loanPaymentCents - m.shortfallCents - (m.incomeCents - m.paycheckSavedCents)

/**
 * The first calendar year in which savings from pay left spending to be met from savings already held. The months with
 * such savings are added up first, so a yearly bill that the rest of the year makes up for is no warning.
 */
export function paycheckWarning(p: Projection, mode: DollarMode): PaycheckWarning | null {
  const saving = p.months.filter((m) => m.paycheckSavedCents > 0)

  for (const year of new Set(saving.map((m) => yearOf(m.month)))) {
    const months = saving.filter((m) => yearOf(m.month) === year)
    const taken = (dollars: DollarMode) => {
      const inDollars = (cents: (m: Month) => number) => sum(months.map((m) => cents(m) / divisors(m, dollars).flow))
      return Math.min(
        inDollars((m) => m.paycheckSavedCents),
        inDollars(beyondPay),
      )
    }
    // Both kinds of dollars must show it, so that they name the same year.
    if (Math.min(taken('future'), taken('today')) < SHOWN_SHORTFALL_CENTS) continue

    const first = months.find((m) => beyondPay(m) >= SHOWN_SHORTFALL_CENTS) ?? months.find((m) => beyondPay(m) > 0)!
    return { month: first.month, year, cents: taken(mode) }
  }
  return null
}
