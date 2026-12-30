import { accountType } from '@/domain/accountTypes'
import { growCents, roundCents } from '@/domain/money'
import type { Account, PlanDoc } from '@/domain/plan'
import { leftoverAccount, receivingAccount, takesLeftOver } from '@/domain/planEdits'
import type { Projection } from '@/engines/projection/simulate'
import {
  leftOverYear,
  paycheckWarning,
  rollUpYears,
  type DollarMode,
  type LeftOverYear,
} from '@/engines/projection/summary'
import { formatMoney, formatMonth, formatMonthName, formatShortMonth } from '@/shared/format'

export type LeftOverAccount = { id: string; name: string; notes: string[] }

export type LeftOverView = {
  state: 'ask' | 'chosen' | 'nothing'
  sentence: string
  /** Where leftover money can be put. */
  accounts: LeftOverAccount[]
  /** Said while cash earns nothing only because nobody set a return. */
  cashNote: string | null
}

const NOTHING = 'Nothing is left to place after savings and refilling cash. Before tax.'

function notes({ type }: Account): string[] {
  const { group, spendable } = accountType(type)
  const limited = group === 'Retirement on your own' || type === 'hsa' || type === 'plan529'
  return [
    ...(limited ? ['FutureLab does not check yearly limits.'] : []),
    ...(spendable ? [] : ['It is never used to pay living costs.']),
  ]
}

/** The year, or for a year that is not full its months, such as "Mar–Dec 2027". */
function period({ year, firstMonth, monthCount }: LeftOverYear): string {
  if (monthCount === 12) return String(year)
  if (monthCount === 1) return formatShortMonth(firstMonth)
  return `${formatMonthName(firstMonth)}–${formatMonthName(firstMonth + monthCount - 1)} ${year}`
}

/** The amount of cash to keep at the end of the year, in the dollars shown. */
function keptCents(plan: PlanDoc, p: Projection, { firstMonth, monthCount }: LeftOverYear, mode: DollarMode) {
  const { value } = plan.cashToKeep
  if (mode === 'today') return value
  return growCents(value, plan.assumptions.inflation.value, firstMonth + monthCount - 1 - p.startMonth)
}

/** What an amount shows as in whole dollars, so that the parts of a sentence add up as they are read. */
const shown = (cents: number) => roundCents(cents / 100) * 100

function sentence(plan: PlanDoc, p: Projection, mode: DollarMode, found: LeftOverYear): string {
  const account = leftoverAccount(plan)
  const when = period(found)
  const left = shown(found.leftOverCents)
  const rest = shown(found.restCents)
  const refill = left - rest

  // Other months of the year spent more than they took in, so the year's figure is below what was left to place.
  if (refill < 0) {
    const goes = account ? `goes into ${account.name}` : 'stays in cash'
    const unpaid = shown(rollUpYears(p, mode).find(({ year }) => year === found.year)!.shortfallCents)
    // Spending that nothing could pay was not taken from savings.
    const taken = -refill - unpaid
    const also = taken > 0 ? ` Over the year, spending also takes ${formatMoney(taken)} out of your savings.` : ''
    return `${formatMoney(rest)} ${goes} in ${when}.${also} Before tax.`
  }

  const total = `${formatMoney(left)} is left over in ${when}`
  const refills = formatMoney(refill)
  const to = `refills cash to ${formatMoney(keptCents(plan, p, found, mode))}`

  if (!plan.leftover) {
    const stays = 'stays in cash until you choose. Before tax.'
    if (!refill) return `${total}. It ${stays}`
    return `${total}. ${refills} of it ${to}. The rest, ${formatMoney(rest)}, ${stays}`
  }
  if (!account) return `${total} and stays in cash. Before tax.`
  if (!refill) return `${total} and goes into ${account.name}. Before tax.`
  return `${total}: ${refills} ${to} and ${formatMoney(rest)} goes into ${account.name}. Before tax.`
}

/** What becomes of money that is left over, and where it can be put. */
export function leftOverView(plan: PlanDoc, projection: Projection, mode: DollarMode): LeftOverView {
  const receiving = receivingAccount(plan)
  const accounts = plan.accounts
    .filter((account) => account.id !== receiving.id && takesLeftOver(account))
    .map((account) => ({ id: account.id, name: account.name, notes: notes(account) }))
  const zero = plan.assumptions.cashReturn.source === 'default' && receiving.annualReturn === null
  const rest = { accounts, cashNote: zero ? 'Cash earns 0% unless you change it.' : null }

  const found = leftOverYear(projection, mode)
  if (!found) return { state: 'nothing', sentence: NOTHING, ...rest }
  return { state: plan.leftover ? 'chosen' : 'ask', sentence: sentence(plan, projection, mode, found), ...rest }
}

/** What to say when saving from the paycheck leaves spending to be met from savings, or null. */
export function paycheckWarningView(projection: Projection, mode: DollarMode): string | null {
  const warning = paycheckWarning(projection, mode)
  if (!warning) return null
  return `After your paycheck savings, pay does not cover spending from ${formatMonth(warning.month)}. Savings you already have cover the rest: ${formatMoney(warning.cents)} in ${warning.year}. Before tax.`
}
