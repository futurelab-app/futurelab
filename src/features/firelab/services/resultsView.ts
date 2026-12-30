import { ageAt, toMonthKey } from '@/domain/months'
import { openingBalanceCents, type PlanDoc } from '@/domain/plan'
import type { Projection } from '@/engines/projection/simulate'
import {
  rollUpYears,
  summarizeProjection,
  type DollarMode,
  type MonthRow,
  type YearRow,
} from '@/engines/projection/summary'
import { formatMoney, formatMonth, formatMonthName, formatRoundedMoney, formatShortMonth } from '@/shared/format'

export type VerdictView = {
  kind: 'lasts' | 'shortfall' | 'empty'
  sentence: string
  support: string
  /** The one line shown on small screens. It carries no money figure. */
  compact: string
}

// A non-breaking space, so a line never ends between "age" and its number.
export const age = (years: number | null) => `age\u00a0${years}`

/** Whether every balance and amount is zero, which leaves nothing to show. */
export function nothingEntered(plan: PlanDoc): boolean {
  const entries = [...plan.incomes, ...plan.expenses]
  return (
    plan.accounts.every((account) => openingBalanceCents(account) === 0) &&
    entries.every((entry) => entry.amountCents === 0)
  )
}

export function verdictView(plan: PlanDoc, projection: Projection, mode: DollarMode): VerdictView {
  if (nothingEntered(plan)) {
    return {
      kind: 'empty',
      sentence: 'Nothing to project yet.',
      support: 'Add a balance, income or spending.',
      compact: 'Nothing to project yet',
    }
  }

  const { firstShortfallMonth, shortfallAge, shortfallCents, finalNetWorthCents, endAge } = summarizeProjection(
    projection,
    mode,
  )

  if (firstShortfallMonth !== null) {
    const when = `${formatMonth(firstShortfallMonth)} (${age(shortfallAge)})`
    return {
      kind: 'shortfall',
      sentence: `Money runs short in ${when}, ${formatRoundedMoney(shortfallCents)} in total.`,
      support: 'Spending that is not covered is recorded, never borrowed.',
      compact: `Short from ${when} · Before tax`,
    }
  }

  return {
    kind: 'lasts',
    sentence: `Your money lasts until ${age(endAge)}.`,
    support: plan.expenses.every((expense) => expense.amountCents === 0)
      ? 'No spending is entered, so nothing draws your money down.'
      : `About ${formatRoundedMoney(finalNetWorthCents)} would be left at ${age(endAge)}.`,
    compact: `Lasts until ${age(endAge)} · Before tax`,
  }
}

/** The note on income that is not spent: one sentence each. */
export function leftOverView(plan: PlanDoc, projection: Projection, mode: DollarMode): string[] {
  // The year is chosen from the amounts actually paid, so that both kinds of dollars name the same one.
  // It needs at least half a dollar left over, which is the least that does not show as $0.
  const index = rollUpYears(projection, 'future').findIndex(
    (year) => year.monthCount === 12 && year.leftOverCents >= 50,
  )
  if (index === -1) return ['No income is left over in any full year.']

  const { year, leftOverCents } = rollUpYears(projection, mode)[index]!
  const cash = plan.accounts.filter((account) => account.type === 'cash')
  // Income is paid into the first cash account.
  const receiving = cash[0]!
  const lines = [
    `Income you do not spend stays in cash and is not invested: ${formatMoney(leftOverCents)} in ${year}, the first full year with money left over.`,
  ]
  if (cash.length > 1) lines.push(`Unspent income goes into ${receiving.name}.`)
  if (plan.assumptions.cashReturn.source === 'default' && receiving.annualReturn === null) {
    lines.push('Cash earns 0% unless you change it.')
  }
  return lines
}

export type TableRow = {
  key: string
  label: string
  detail: string | null
  netWorth: string
  income: string
  spending: string
  leftOver: string
  shortfall: string | null
  growth: string
  cash: string
  investments: string
}

export type TableView = {
  heading: string
  hasShortfall: boolean
  captions: string[]
  years: (TableRow & { months: TableRow[] })[]
}

type Amounts = Omit<MonthRow, 'month'>

function tableRow(amounts: Amounts, key: string, label: string, detail: string | null): TableRow {
  return {
    key,
    label,
    detail,
    netWorth: formatMoney(amounts.netWorthCents),
    income: formatMoney(amounts.incomeCents),
    spending: formatMoney(amounts.spendingCents),
    leftOver: formatMoney(amounts.leftOverCents),
    shortfall: amounts.shortfallCents > 0 ? formatMoney(amounts.shortfallCents) : null,
    growth: formatMoney(amounts.growthAfterFeesCents),
    cash: formatMoney(amounts.cashCents),
    investments: formatMoney(amounts.investmentCents),
  }
}

/** "2027", or for a year that is not full "2027 · Mar–Dec (10 months)". */
function yearLabel({ year, firstMonth, monthCount }: YearRow): string {
  if (monthCount === 12) return String(year)
  const first = formatMonthName(firstMonth)
  const span = monthCount === 1 ? first : `${first}–${formatMonthName(firstMonth + monthCount - 1)}`
  return `${year} · ${span} (${monthCount === 1 ? '1 month' : `${monthCount} months`})`
}

export function tableView(projection: Projection, mode: DollarMode): TableView {
  const captions = ['Rounded to the nearest dollar, so a row can differ by $1.']
  if (mode === 'today') {
    captions.push("Rows don't add up exactly, because inflation lowers the value of balances. Future dollars add up.")
  }

  return {
    heading: `Year by year, before tax, in ${mode === 'today' ? "today's" : 'future'} dollars`,
    hasShortfall: summarizeProjection(projection, mode).firstShortfallMonth !== null,
    captions,
    years: rollUpYears(projection, mode).map((year) => ({
      ...tableRow(
        year,
        String(year.year),
        yearLabel(year),
        // The age at the end of the row.
        age(ageAt(projection.birthMonth, year.months.at(-1)!.month)),
      ),
      months: year.months.map((month) => tableRow(month, toMonthKey(month.month), formatShortMonth(month.month), null)),
    })),
  }
}
