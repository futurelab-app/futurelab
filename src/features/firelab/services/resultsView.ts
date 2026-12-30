import { accountType } from '@/domain/accountTypes'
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

/** Whether every balance, value and amount is zero, which leaves nothing to show. */
export function nothingEntered(plan: PlanDoc): boolean {
  const entries = [...plan.incomes, ...plan.expenses]
  return (
    plan.accounts.every((account) => openingBalanceCents(account) === 0) &&
    plan.properties.every((property) => property.valueCents === 0) &&
    plan.loans.every((loan) => loan.balanceCents === 0) &&
    entries.every((entry) => entry.amountCents === 0)
  )
}

/** Says what the plan holds that the figure left at the end does not count, or nothing when it counts everything. */
function notInFigure(plan: PlanDoc): string {
  const names: string[] = []
  if (plan.properties.length) names.push('property')
  if (plan.loans.length) names.push('debts')
  if (plan.accounts.some((account) => !accountType(account.type).spendable)) names.push('529 savings')

  const last = names.pop()
  if (!last) return ''
  const listed = names.length ? `${names.join(', ')} and ${last}` : last
  const verb = listed === 'property' ? 'is' : 'are'
  return ` ${listed[0]!.toUpperCase()}${listed.slice(1)} ${verb} not in this figure.`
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

  const { firstShortfallMonth, shortfallAge, shortfallCents, leftAtEndCents, endAge } = summarizeProjection(
    projection,
    mode,
  )

  if (firstShortfallMonth !== null) {
    const when = `${formatMonth(firstShortfallMonth)} (${age(shortfallAge)})`
    return {
      kind: 'shortfall',
      sentence: `Money runs short in ${when}, ${formatRoundedMoney(shortfallCents)} in total.`,
      support: projection.shortfalls.some(({ kind }) => kind === 'loan')
        ? 'Spending and loan payments that are not covered are recorded, never borrowed.'
        : 'Spending that is not covered is recorded, never borrowed.',
      compact: `Short from ${when} · Before tax`,
    }
  }

  const drawsNothing =
    plan.expenses.every((expense) => expense.amountCents === 0) &&
    projection.months.every((month) => month.loanPaymentCents === 0)

  return {
    kind: 'lasts',
    sentence: `Your money lasts until ${age(endAge)}.`,
    support: drawsNothing
      ? 'No spending is entered, so nothing draws your money down.'
      : `About ${formatRoundedMoney(leftAtEndCents)} in cash and investments would be left at ${age(endAge)}.${notInFigure(plan)}`,
    compact: `Lasts until ${age(endAge)} · Before tax`,
  }
}

export type TableRow = {
  key: string
  label: string
  detail: string | null
  netWorth: string
  income: string
  spending: string
  loanPayments: string
  saved: string
  match: string
  leftOver: string
  shortfall: string | null
  growth: string
  cash: string
  investments: string
  retirement: string
  property: string
  owed: string
}

export type Column = Exclude<keyof TableRow, 'key' | 'label' | 'detail'>

export type TableView = {
  heading: string
  /** A plan gets the columns for what it has. */
  shows: Record<Column, boolean>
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
    loanPayments: formatMoney(amounts.loanPaymentCents),
    saved: formatMoney(amounts.savedCents),
    match: formatMoney(amounts.matchCents),
    leftOver: formatMoney(amounts.leftOverCents),
    shortfall: amounts.shortfallCents > 0 ? formatMoney(amounts.shortfallCents) : null,
    growth: formatMoney(amounts.growthAfterFeesCents),
    cash: formatMoney(amounts.cashCents),
    investments: formatMoney(amounts.investmentCents - amounts.retirementCents),
    retirement: formatMoney(amounts.retirementCents),
    property: formatMoney(amounts.propertyCents),
    owed: formatMoney(amounts.owedCents),
  }
}

/** "2027", or for a year that is not full "2027 · Mar–Dec (10 months)". */
function yearLabel({ year, firstMonth, monthCount }: YearRow): string {
  if (monthCount === 12) return String(year)
  const first = formatMonthName(firstMonth)
  const span = monthCount === 1 ? first : `${first}–${formatMonthName(firstMonth + monthCount - 1)}`
  return `${year} · ${span} (${monthCount === 1 ? '1 month' : `${monthCount} months`})`
}

function shownColumns(projection: Projection, years: YearRow[], mode: DollarMode): TableView['shows'] {
  const groups = projection.accounts.map((account) => accountType(account.type).chartGroup)
  const loans = projection.loans.length > 0
  return {
    netWorth: true,
    income: true,
    spending: true,
    loanPayments: loans,
    saved: years.some((year) => year.savedCents > 0),
    match: years.some((year) => year.matchCents > 0),
    leftOver: true,
    shortfall: summarizeProjection(projection, mode).firstShortfallMonth !== null,
    growth: true,
    cash: true,
    // Also with no account but cash, where a zero says that nothing is invested.
    investments: groups.includes('investments') || groups.every((group) => group === 'cash'),
    retirement: groups.includes('retirement'),
    property: projection.properties.length > 0,
    owed: loans,
  }
}

export function tableView(projection: Projection, mode: DollarMode): TableView {
  const years = rollUpYears(projection, mode)
  const shows = shownColumns(projection, years, mode)
  const captions = ['Rounded to the nearest dollar, so a row can differ by $1.']
  if (mode === 'today') {
    captions.push("Rows don't add up exactly, because inflation lowers the value of balances. Future dollars add up.")
  }
  captions.push('Left over refills cash to the amount you keep before it goes anywhere else.')
  if (shows.match) captions.push('Employer money is not part of Left over.')
  if (shows.property || shows.owed) captions.push('Changes in property value and loan interest have no column.')

  return {
    heading: `Year by year, before tax, in ${mode === 'today' ? "today's" : 'future'} dollars`,
    shows,
    captions,
    years: years.map((year) => ({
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
