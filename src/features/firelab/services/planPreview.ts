import { openingBalanceCents, type PlanDoc } from '@/domain/plan'
import { toMonthIndex } from '@/domain/months'
import { MAX_VERSIONS, type PlanVersion } from '@/domain/planVersion'
import { resolveDateRef } from '@/engines/projection/compile'
import { simulatePlan } from '@/engines/projection/simulate'
import type { DollarMode } from '@/engines/projection/summary'
import { formatMoney, formatMonth } from '@/shared/format'
import { verdictView } from './resultsView'

/** A plan, with the number of earlier versions that go with it, or null where the count says nothing. */
export type PreviewSide = { plan: PlanDoc; versions: number | null }

export type PreviewRow = { label: string; value: string; different: boolean }

const PER_YEAR = { monthly: 12, yearly: 1, weekly: 52, biweekly: 26, once: 0 } as const

const sum = <T>(items: readonly T[], cents: (item: T) => number) =>
  items.reduce((total, item) => total + cents(item), 0)

function totals(plan: PlanDoc) {
  const accounts = sum(plan.accounts, openingBalanceCents)
  const property = sum(plan.properties, (item) => item.valueCents)
  const debts = sum(plan.loans, (item) => item.balanceCents)
  return { accounts, property, debts, netWorth: accounts + property - debts }
}

/** The expenses that run in the first month, as entered, over a year. */
function yearlySpendingCents(plan: PlanDoc): number {
  const start = toMonthIndex(plan.startMonth)
  const running = plan.expenses.filter(
    (expense) => resolveDateRef(expense.start, plan) <= start && start < resolveDateRef(expense.end, plan),
  )
  return sum(running, (expense) => expense.amountCents * PER_YEAR[expense.frequency])
}

function result(plan: PlanDoc, mode: DollarMode): string {
  try {
    const outcome = simulatePlan(plan)
    if (outcome.ok) return verdictView(plan, outcome.projection, mode).sentence
    return 'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.'
  } catch {
    return "The projection couldn't be calculated."
  }
}

function figures({ plan, versions }: PreviewSide, mode: DollarMode): [label: string, value: string][] {
  const { accounts, property, debts, netWorth } = totals(plan)
  return [
    ['Plan starts', formatMonth(toMonthIndex(plan.startMonth))],
    ['Accounts', String(plan.accounts.length)],
    ['Account balances', formatMoney(accounts)],
    ['Property', formatMoney(property)],
    ['Debts', formatMoney(debts)],
    ['Net worth at the start', formatMoney(netWorth)],
    ['Yearly spending', formatMoney(yearlySpendingCents(plan))],
    ...(versions === null ? [] : [['Earlier versions', String(versions)] as [string, string]]),
    ['Result', result(plan, mode)],
  ]
}

/** The figures of one side, each marked where the other side says something else. */
export function previewRows(side: PreviewSide, other: PreviewSide | null, mode: DollarMode): PreviewRow[] {
  const theirs = new Map(other ? figures(other, mode) : [])
  return figures(side, mode).map(([label, value]) => ({
    label,
    value,
    different: theirs.has(label) && theirs.get(label) !== value,
  }))
}

/** Whether two plans are equal in everything but the revision and the time of the last change. */
export function samePlan(a: PlanDoc, b: PlanDoc): boolean {
  // Both come from parsing, which writes the keys in one order.
  const content = (plan: PlanDoc) => JSON.stringify({ ...plan, revision: 0, changedAt: null })
  return content(a) === content(b)
}

export function netWorthAtStart(plan: PlanDoc): string {
  return formatMoney(totals(plan).netWorth)
}

type Kept = Omit<PlanVersion, 'plan'> & { plan: PlanDoc | null }

/** How many of the oldest versions go when `added` joins the `stored` ones, as storage will do it. */
export function droppedVersions(stored: readonly Kept[], added: readonly PlanVersion[], keepsCurrent: boolean): number {
  const key = ({ savedAt, reason, plan }: Kept) => JSON.stringify([savedAt, reason, plan])
  const seen = new Set(stored.map(key))
  const joined = added.filter((version) => !seen.has(key(version)) && !!seen.add(key(version)))
  return Math.max(0, stored.length + joined.length + (keepsCurrent ? 1 : 0) - MAX_VERSIONS)
}
