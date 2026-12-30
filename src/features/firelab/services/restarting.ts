import { ageAt, toMonthIndex } from '@/domain/months'
import { MAX_END_AGE, openingBalanceCents, type Frequency, type PlanDoc } from '@/domain/plan'
import { endAgeToAsk, restartPlan, type RestartChange, type RestartReason, type RestartValues } from '@/domain/restart'
import { formatAmount, formatMonth, formatRate } from '@/shared/format'
import { moneyError } from '@/shared/inputs/errorText'
import { parseMoney, parseWholeNumber } from '@/shared/parse'
import { interestProblem } from './loanView'
import { replaceCurrentPlan } from './planEditor'
import { announceReplacement } from './replacement'

/** Why balances cannot be updated in `month`, or null when they can. */
export function restartBlock(plan: PlanDoc, month: number): string | null {
  const start = toMonthIndex(plan.startMonth)
  if (start === month) return 'Your plan starts this month. Change balances under Accounts, Property and Loans.'
  if (start > month) return `Your plan starts in ${formatMonth(start)}. You can update balances after that month.`
  return ageAt(toMonthIndex(plan.members[0]!.birthMonth), month) < MAX_END_AGE
    ? null
    : "Your plan has reached its last age, so it can't be restarted."
}

/** What has been typed, by the key of its field. A payment that was not touched has no entry. */
export type Entries = Record<string, string>

export type ValueField = {
  key: string
  label: string
  helper: string
  /** The old value as the field holds it. */
  same: string
  payment: { key: string; stored: string } | null
}

export type RestartFields = {
  /** Set when the entered end age is not above the age at the new start. */
  endAge: { helper: string } | null
  /** Only the groups that hold something. */
  groups: { heading: string; fields: ValueField[] }[]
}

const money = (cents: number) => `$${formatAmount(cents)}`

/** Everything whose value is asked for, in the order it is shown. */
export function restartFields(plan: PlanDoc, month: number): RestartFields {
  const start = toMonthIndex(plan.startMonth)
  const field = (
    kind: 'account' | 'property' | 'loan',
    item: { id: string; name: string; balanceMonth: string | null },
    cents: number,
    payment: ValueField['payment'] = null,
  ): ValueField => {
    const asOf = item.balanceMonth === null ? start : toMonthIndex(item.balanceMonth)
    const helper = `Was ${money(cents)} in ${formatMonth(asOf)}.`
    return { key: `${kind}:${item.id}`, label: item.name, helper, same: formatAmount(cents), payment }
  }
  const age = endAgeToAsk(plan, month)

  return {
    endAge:
      age === null
        ? null
        : {
            helper: `You will be ${age} when the plan restarts, and the plan ends at age ${plan.members[0]!.endAge.value}. Enter a higher age.`,
          },
    groups: [
      { heading: 'Accounts', fields: plan.accounts.map((item) => field('account', item, openingBalanceCents(item))) },
      { heading: 'Property', fields: plan.properties.map((item) => field('property', item, item.valueCents)) },
      {
        heading: 'Loans and debts',
        fields: plan.loans.map((item) =>
          field('loan', item, item.balanceCents, {
            key: `payment:${item.id}`,
            stored: formatAmount(item.paymentCents),
          }),
        ),
      },
    ].filter((group) => group.fields.length > 0),
  }
}

/** Whether anything typed would be lost by closing. */
export function hasEntries(plan: PlanDoc, entries: Entries): boolean {
  return Object.entries(entries).some(([key, text]) => {
    const loan = plan.loans.find(({ id }) => key === `payment:${id}`)
    return text !== (loan ? formatAmount(loan.paymentCents) : '')
  })
}

export type ReadEntries =
  | { ok: true; values: RestartValues }
  /** The errors in the order of the fields, and how many values are blank. */
  | { ok: false; errors: Record<string, string>; missing: number }

export function readEntries(plan: PlanDoc, month: number, entries: Entries): ReadEntries {
  const fields = restartFields(plan, month)
  const values: RestartValues = { month, accounts: {}, properties: {}, loans: {} }
  const errors: Record<string, string> = {}
  let missing = 0

  const age = endAgeToAsk(plan, month)
  if (age !== null) {
    const parsed = parseWholeNumber(entries.endAge ?? '', age + 1, MAX_END_AGE)
    if (parsed.ok) values.endAge = parsed.value
    else {
      errors.endAge = `Enter a whole age from ${age + 1} to ${MAX_END_AGE}.`
      if (parsed.error === 'empty') missing++
    }
  }

  const amount = (field: ValueField): number | null => {
    const parsed = parseMoney(entries[field.key] ?? '')
    if (parsed.ok) return parsed.value
    if (parsed.error === 'empty') {
      errors[field.key] = `Enter today's value for ${field.label}.`
      missing++
    } else errors[field.key] = moneyError('amount', parsed.error)
    return null
  }

  for (const field of fields.groups.flatMap((group) => group.fields)) {
    const [kind, ...rest] = field.key.split(':')
    const id = rest.join(':')
    const cents = amount(field)
    if (kind === 'account' && cents !== null) values.accounts[id] = cents
    if (kind === 'property' && cents !== null) values.properties[id] = cents
    if (!field.payment) continue

    const loan = plan.loans.find((item) => item.id === id)!
    // A debt with nothing owed makes no more payments, so its payment is not asked for.
    if (cents === 0) {
      values.loans[id] = { balanceCents: 0, paymentCents: loan.paymentCents }
      continue
    }
    const { key, stored } = field.payment
    const payment = parseMoney(entries[key] ?? stored)
    if (!payment.ok && payment.error === 'tooLarge') errors[key] = moneyError('payment', payment.error)
    else if (!payment.ok || payment.value === 0) {
      errors[key] = 'Enter an amount such as 400.'
      if (!payment.ok && payment.error === 'empty') missing++
    } else if (cents !== null) {
      const terms = { balanceCents: cents, annualRate: loan.annualRate, paymentCents: payment.value }
      const problem = interestProblem(terms)
      if (problem) errors[key] = problem
      else values.loans[id] = { balanceCents: cents, paymentCents: payment.value }
    }
  }

  return Object.keys(errors).length ? { ok: false, errors, missing } : { ok: true, values }
}

export type ReviewLine = { key: string; text: string; note?: string; mark?: 'Default' | 'Your value' }

export type Review = {
  /** The restarted plan, which is what gets saved. */
  next: PlanDoc
  groups: { heading: string; lines: ReviewLine[] }[]
}

const UNIT: Record<Frequency, string> = {
  monthly: 'a month',
  yearly: 'a year',
  weekly: 'a week',
  biweekly: 'every two weeks',
  once: 'one time',
}

const REASON: Record<Exclude<RestartReason, 'none'>, string> = {
  inflation: 'inflation',
  salaryGrowth: 'salary growth',
  expenseGrowth: 'expense growth',
  own: 'its own rate',
}

const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, useGrouping: false })

function raisedNote({ reason, rate }: RestartChange, from: number, months: number): string | undefined {
  if (reason === 'none') return undefined
  const percent = oneDecimal.format(Math.abs((1 + rate) ** (months / 12) - 1) * 100)
  const shown = percent === '0' ? 'less than 0.1' : percent
  return `${rate < 0 ? 'Lowered' : 'Raised'} ${shown}% for ${REASON[reason]} since ${formatMonth(from)}.`
}

/** What restarting with these values would do, amount by amount. */
export function reviewRestart(plan: PlanDoc, values: RestartValues): Review | null {
  const restarted = restartPlan(plan, values)
  if (!restarted) return null

  const start = toMonthIndex(plan.startMonth)
  const months = values.month - start
  const raised: ReviewLine[] = []
  const also: ReviewLine[] = []
  const unchanged: ReviewLine[] = []
  const past: ReviewLine[] = []

  const named = ({ id, kind }: RestartChange): { name: string; unit: string; mark?: ReviewLine['mark'] } => {
    if (kind === 'cashToKeep') {
      const mark = plan.cashToKeep.source === 'default' ? 'Default' : 'Your value'
      return { name: 'Amount to keep in cash', unit: '', mark }
    }
    if (kind === 'contribution') {
      const saving = plan.contributions.find((item) => item.id === id)!
      const account = plan.accounts.find((item) => item.id === saving.accountId)!
      const unit = saving.amount.kind === 'amount' ? ` ${UNIT[saving.amount.frequency]}` : ''
      return { name: `You add to ${account.name}`, unit }
    }
    const item = (kind === 'income' ? plan.incomes : plan.expenses).find((each) => each.id === id)!
    return { name: item.name, unit: ` ${UNIT[item.frequency]}` }
  }

  for (const change of restarted.changes) {
    const key = `${change.kind}:${change.id}`
    if (change.kind === 'endAge') {
      also.push({ key, text: `Plan to age: ${change.before} to ${change.after}` })
      continue
    }
    const { name, unit, mark } = named(change)
    if (change.after !== change.before) {
      const text = `${name}: ${money(change.before)} to ${money(change.after)}${unit}`
      raised.push({ key, text, note: raisedNote(change, start, months), mark })
    } else {
      const list = change.past ? past : unchanged
      list.push({ key, text: `${name}: ${money(change.before)}${unit}`, mark })
    }
  }

  for (const saving of plan.contributions) {
    if (saving.amount.kind !== 'percent') continue
    const income = plan.incomes.find((item) => item.id === saving.incomeId)
    // A saving whose income was deleted is not counted, and nothing about it changes.
    if (!income) continue
    const account = plan.accounts.find((item) => item.id === saving.accountId)!
    const line = {
      key: `contribution:${saving.id}`,
      text: `You add to ${account.name}: ${formatRate(saving.amount.share)}% of ${income.name}`,
    }
    const ended = restarted.changes.some((change) => change.id === income.id && change.kind === 'income' && change.past)
    ;(ended ? past : unchanged).push(line)
  }

  for (const loan of plan.loans) {
    const { balanceCents, paymentCents } = values.loans[loan.id]!
    const name = `Payment on ${loan.name}`
    const key = `payment:${loan.id}`
    if (balanceCents === 0) past.push({ key, text: `${name}: ${money(loan.paymentCents)} a month` })
    else if (paymentCents === loan.paymentCents) {
      unchanged.push({ key, text: `${name}: ${money(paymentCents)} a month` })
    } else also.push({ key, text: `${name}: ${money(loan.paymentCents)} to ${money(paymentCents)} a month` })
  }

  return {
    next: restarted.plan,
    groups: [
      { heading: 'Raised to keep their meaning', lines: raised },
      { heading: 'Also changed', lines: also },
      { heading: 'Not changed', lines: unchanged },
      { heading: 'Already past, no longer counted', lines: past },
    ].filter((group) => group.lines.length > 0),
  }
}

/**
 * Saves the restarted plan over `previous`, which must be the plan as stored when it was read, and offers the way back.
 */
export async function performRestart(previous: PlanDoc, next: PlanDoc) {
  const { id, revision } = previous
  const result = await replaceCurrentPlan(next, { reason: 'restart', expected: { id, revision } })
  if (result.ok) {
    const month = formatMonth(toMonthIndex(next.startMonth))
    const text = `Plan restarted from ${month}. The earlier version is kept.`
    announceReplacement(previous, result.plan, { text, label: 'Undo' })
  }
  return result
}
