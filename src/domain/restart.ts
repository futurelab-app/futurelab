import { growCents } from './money'
import { ageAt, toMonthIndex, toMonthKey } from './months'
import {
  defaultEndAge,
  MAX_CENTS,
  MAX_END_AGE,
  type Contribution,
  type Expense,
  type Income,
  type PlanDoc,
} from './plan'
import { itemGrowth, resolveDateRef, savingRate } from './planRules'

export type RestartReason = 'inflation' | 'salaryGrowth' | 'expenseGrowth' | 'own' | 'none'

export type RestartChange = {
  id: string
  kind: 'income' | 'expense' | 'contribution' | 'cashToKeep' | 'endAge'
  /** Cents, or an age for the end age. */
  before: number
  after: number
  reason: RestartReason
  /** The yearly rate the amount was raised by, or 0. */
  rate: number
  /** Ended or happened before the new start, so it is no longer counted. */
  past: boolean
}

export type RestartValues = {
  /** The new start month. */
  month: number
  accounts: Record<string, number>
  properties: Record<string, number>
  loans: Record<string, { balanceCents: number; paymentCents: number }>
  endAge?: number
}

export type Restarted = { plan: PlanDoc; changes: RestartChange[] }

const ageIn = (plan: PlanDoc, month: number) => ageAt(toMonthIndex(plan.members[0]!.birthMonth), month)

/** The age at the new start when an entered end age is no longer above it, so that a higher one is needed. */
export function endAgeToAsk(plan: PlanDoc, month: number): number | null {
  const { endAge } = plan.members[0]!
  const age = ageIn(plan, month)
  return endAge.source === 'entered' && endAge.value <= age ? age : null
}

/** A plan default that follows the plan rate is told as what that rate follows. */
function reasonOf(plan: PlanDoc, kind: Income['growth']['kind'] | Expense['growth']['kind']): RestartReason {
  switch (kind) {
    case 'planSalaryGrowth':
      return plan.assumptions.salaryGrowth.value.follow === 'inflation' ? 'inflation' : 'salaryGrowth'
    case 'planExpenseGrowth':
      return plan.assumptions.expenseGrowth.value.follow === 'inflation' ? 'inflation' : 'expenseGrowth'
    case 'custom':
      return 'own'
    case 'inflation':
    case 'none':
      return kind
  }
}

/**
 * The plan brought to a later start month with what everything is worth then, and every amount it counts from the plan
 * start raised by its own rate. Null when the month is not later, a value is missing or the end age does not fit.
 */
export function restartPlan(plan: PlanDoc, values: RestartValues): Restarted | null {
  const { month, accounts, properties, loans } = values
  const months = month - toMonthIndex(plan.startMonth)
  const member = plan.members[0]!
  const age = ageIn(plan, month)
  const endAge = member.endAge.source === 'default' ? defaultEndAge(age) : (values.endAge ?? member.endAge.value)
  if (months <= 0 || endAge <= age || endAge > MAX_END_AGE) return null
  if (plan.accounts.some(({ id }) => accounts[id] === undefined)) return null
  if (plan.properties.some(({ id }) => properties[id] === undefined)) return null
  if (plan.loans.some(({ id }) => loans[id] === undefined)) return null

  const balanceMonth = toMonthKey(month)
  const moved: PlanDoc = {
    ...plan,
    startMonth: balanceMonth,
    members: [{ ...member, endAge: { ...member.endAge, value: endAge } }],
  }
  const changes: RestartChange[] = []
  const raise = (cents: number, rate: number) => Math.min(growCents(cents, rate, months), MAX_CENTS)

  function restate<Item extends Income | Expense>(kind: 'income' | 'expense', item: Item): Item {
    const once = item.frequency === 'once'
    // Without a month of its own, it would happen again at the new start.
    const dated: Item =
      once && item.start.at === 'planStart' ? { ...item, start: { at: 'month', month: plan.startMonth } } : item
    const past = once ? resolveDateRef(dated.start, moved) < month : resolveDateRef(dated.end, moved) <= month
    const growth = itemGrowth(plan, item)
    const counted = growth.followsPlan || item.start.at === 'planStart'
    const rate = counted && !past ? growth.rate : 0
    const amountCents = raise(item.amountCents, rate)
    const reason = reasonOf(plan, item.growth.kind)
    changes.push({ id: item.id, kind, before: item.amountCents, after: amountCents, reason, rate, past })
    return { ...dated, amountCents }
  }

  const incomes = plan.incomes.map((item) => restate('income', item))
  const expenses = plan.expenses.map((item) => restate('expense', item))

  function restateSaving(item: Contribution): Contribution {
    const { amount } = item
    if (amount.kind === 'percent') return item
    const income = changes.find((change) => change.kind === 'income' && change.id === item.incomeId)
    // A saving whose income was deleted is not counted, and is kept as it was stored.
    const past = !!income?.past
    const rate = past || (item.incomeId !== null && !income) ? 0 : savingRate(plan, amount.growth)
    const cents = raise(amount.cents, rate)
    const reason = amount.growth.kind === 'custom' ? 'own' : amount.growth.kind
    changes.push({ id: item.id, kind: 'contribution', before: amount.cents, after: cents, reason, rate, past })
    return { ...item, amount: { ...amount, cents } }
  }

  const contributions = plan.contributions.map(restateSaving)

  const inflation = plan.assumptions.inflation.value
  const cashToKeep = { ...plan.cashToKeep, value: raise(plan.cashToKeep.value, inflation) }
  changes.push({
    id: 'cashToKeep',
    kind: 'cashToKeep',
    before: plan.cashToKeep.value,
    after: cashToKeep.value,
    reason: 'inflation',
    rate: inflation,
    past: false,
  })
  if (endAge !== member.endAge.value) {
    const before = member.endAge.value
    changes.push({ id: member.id, kind: 'endAge', before, after: endAge, reason: 'none', rate: 0, past: false })
  }

  return {
    plan: {
      ...moved,
      accounts: plan.accounts.map((item) => ({ ...item, openingCents: accounts[item.id]!, balanceMonth })),
      properties: plan.properties.map((item) => ({ ...item, valueCents: properties[item.id]!, balanceMonth })),
      loans: plan.loans.map((item) => ({ ...item, ...loans[item.id]!, balanceMonth })),
      incomes,
      expenses,
      contributions,
      cashToKeep,
    },
    changes,
  }
}
