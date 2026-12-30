import { toMonthIndex, toMonthKey } from '@/domain/months'
import type { DateRef, Expense, Frequency, Income, PlanDoc } from '@/domain/plan'
import { resolveDateRef } from '@/engines/projection/compile'
import { formatMoney, formatMonth } from '@/shared/format'

export type CashFlow = Pick<Income | Expense, 'amountCents' | 'frequency' | 'growth' | 'start' | 'end' | 'payMonth'>
export type DateProblem = { field: 'start' | 'end'; message: string }

/** A start or end as a form holds it. What is typed for one choice stays while another is chosen. */
export type DateChoice = { at: DateRef['at']; month: string; year: string; age: string; memberId?: string }
/** A repeating item has a start and an end. A one-time item has only "when". */
export type DateChoices = { start: DateChoice; end: DateChoice; when: DateChoice }

export const blankChoice = (at: DateRef['at']): DateChoice => ({ at, month: '', year: '', age: '' })

export function toChoice(ref: DateRef): DateChoice {
  const choice = blankChoice(ref.at)
  if (ref.at === 'month') {
    const month = toMonthIndex(ref.month)
    return { ...choice, month: String((month % 12) + 1), year: String(Math.floor(month / 12)) }
  }
  if (ref.at === 'age') return { ...choice, age: String(ref.age), memberId: ref.memberId }
  return ref.at === 'retirement' ? { ...choice, memberId: ref.memberId } : choice
}

/** The date a choice stands for, or null while something it needs is not filled in. */
export function toRef({ at, month, year, age, memberId }: DateChoice, me: string): DateRef | null {
  switch (at) {
    case 'planStart':
    case 'planEnd':
      return { at }
    case 'retirement':
      return { at, memberId: memberId ?? me }
    case 'age':
      return /^\d+$/.test(age.trim()) ? { at, memberId: memberId ?? me, age: Number(age) } : null
    case 'month':
      return month && /^\d{4}$/.test(year.trim())
        ? { at, month: toMonthKey(Number(year) * 12 + Number(month) - 1) }
        : null
  }
}

export const sameDate = (a: DateRef, b: DateRef) => JSON.stringify(toChoice(a)) === JSON.stringify(toChoice(b))

/** A date as it reads inside a sentence. */
function words(choice: DateChoice, me: string): string {
  const ref = toRef(choice, me)
  if (!ref) return choice.at === 'month' ? 'a date you choose' : 'an age you choose'
  switch (ref.at) {
    case 'planStart':
      return 'now'
    case 'planEnd':
      return 'the end of the plan'
    case 'month':
      return formatMonth(toMonthIndex(ref.month))
    case 'age':
      return `age ${ref.age}`
    case 'retirement':
      return 'retirement'
  }
}

const AT: Record<DateRef['at'], string> = { planStart: '', planEnd: 'at ', month: 'in ', age: 'at ', retirement: 'at ' }

/** The phrase for dates as they are being chosen, some of which may not be filled in yet. */
export function choicePhrase(plan: PlanDoc, frequency: Frequency, dates: DateChoices): string {
  const me = plan.members[0]!.id
  if (frequency === 'once') {
    const { when } = dates
    return toRef(when, me) ? `Once, ${AT[when.at]}${words(when, me)}` : 'Once, choose when'
  }
  const { start, end } = dates
  if (start.at !== 'planStart') return `From ${words(start, me)} until ${words(end, me)}`
  return `Now ${end.at === 'planEnd' ? 'to' : 'until'} ${words(end, me)}`
}

export function datePhrase(plan: PlanDoc, item: CashFlow): string {
  const start = toChoice(item.start)
  return choicePhrase(plan, item.frequency, { start, end: toChoice(item.end), when: start })
}

export const HOW_OFTEN: Record<Frequency, string> = {
  monthly: 'per month',
  yearly: 'per year',
  weekly: 'every week',
  biweekly: 'every two weeks',
  once: 'one time',
}

const longMonth = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })

/** "March", for a calendar month counted from 1. */
export const monthName = (month: number) => longMonth.format(Date.UTC(2000, month - 1, 1))

export function amountPhrase({
  amountCents,
  frequency,
  payMonth,
}: Pick<CashFlow, 'amountCents' | 'frequency' | 'payMonth'>): string {
  const paid = payMonth === null ? '' : `, paid in ${monthName(payMonth)}`
  return `${formatMoney(amountCents)} ${HOW_OFTEN[frequency]}${paid}`
}

export function otherUnitPhrase({
  amountCents,
  frequency,
  payMonth,
}: Pick<CashFlow, 'amountCents' | 'frequency' | 'payMonth'>): string | null {
  switch (frequency) {
    case 'once':
      return null
    case 'yearly':
      return payMonth === null ? `About ${formatMoney(amountCents / 12)} a month` : null
    case 'monthly':
      return `About ${formatMoney(amountCents * 12)} a year`
    case 'weekly':
      return `About ${formatMoney(amountCents * 52)} a year`
    case 'biweekly':
      return `About ${formatMoney(amountCents * 26)} a year`
  }
}

type Dated = Pick<CashFlow, 'frequency' | 'start' | 'end'>

/**
 * What is wrong with the dates of an item being saved, which `stored` held until now. A retirement that is already past
 * is not wrong: the row says the item is not counted. Nor is a stored date that has passed since, which would otherwise
 * stop the item from being changed at all.
 */
export function checkDates(plan: PlanDoc, item: Dated, stored: Dated | null = null): DateProblem | null {
  const planStart = toMonthIndex(plan.startMonth)
  const born = toMonthIndex(plan.members[0]!.birthMonth)
  const once = item.frequency === 'once'
  // A one-time amount needs an age that begins in the plan. Anything else may start at the age the person is.
  const youngest = (once ? Math.ceil : Math.floor)((planStart - born) / 12)
  // The "when" of a one-time amount and the start of a repeating one are different questions.
  const saved = stored && (stored.frequency === 'once') === once ? stored : null
  const keptStart = !!saved && sameDate(item.start, saved.start)
  const keptEnd = !!saved && sameDate(item.end, saved.end)

  function passed(ref: DateRef): string | null {
    if (ref.at === 'age') return ref.age < youngest ? `Choose an age of ${youngest} or older.` : null
    if (ref.at !== 'month') return null
    return toMonthIndex(ref.month) < planStart ? `Choose ${formatMonth(planStart)} or later.` : null
  }

  const startPassed = keptStart ? null : passed(item.start)
  if (startPassed) return { field: 'start', message: startPassed }
  if (once) return null

  const endPassed = keptEnd ? null : passed(item.end)
  if (endPassed) return { field: 'end', message: endPassed }
  if (keptStart && keptEnd) return null

  const end = resolveDateRef(item.end, plan)
  if (item.start.at === 'planStart' && item.end.at === 'retirement' && end <= planStart) return null
  return end > Math.max(resolveDateRef(item.start, plan), planStart)
    ? null
    : { field: 'end', message: 'End must be after start.' }
}

/** Why the projection never counts an item, or null when it does. */
export function rowNote(plan: PlanDoc, item: Dated & Pick<CashFlow, 'payMonth'>): string | null {
  const planStart = toMonthIndex(plan.startMonth)
  const once = item.frequency === 'once'
  const start = resolveDateRef(item.start, plan)
  // The engine posts from the start up to, not including, the end, and only in the months of the plan.
  const end = once ? start + 1 : resolveDateRef(item.end, plan)
  const first = Math.max(start, planStart)
  const after = Math.min(end, resolveDateRef({ at: 'planEnd' }, plan))
  if (first < after) {
    if (item.payMonth === null) return null
    // The first month from `first` on that is the paid month of the year.
    const paid = first + ((item.payMonth - 1 - (first % 12) + 12) % 12)
    return paid < after ? null : 'Never happens: its month is outside these dates.'
  }

  const last = once ? item.start : item.end
  const retiredBefore = last.at === 'retirement' && resolveDateRef(last, plan) <= planStart
  if (retiredBefore && (once || start <= planStart)) return 'Not counted: retirement is before the plan starts.'
  if (item.start.at === 'retirement' || last.at === 'retirement')
    return 'Never happens with your current retirement age.'
  return 'Never happens: these dates are outside the plan.'
}
