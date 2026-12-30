import { toMonthIndex } from '@/domain/months'
import {
  EXPENSE_CATEGORIES,
  GROWTH_LIMITS,
  MAX_END_AGE,
  NAME_LIMIT,
  type DateRef,
  type Expense,
  type Income,
  type PlanDoc,
} from '@/domain/plan'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError, wholeAgeError } from '@/shared/inputs/errorText'
import { parseMoney, parsePercent, parseWholeNumber, type ParseError } from '@/shared/parse'
import { blankChoice, checkDates, sameDate, toChoice, toRef, type DateChoice } from '../services/cashFlowView'

const dateChoice = z.object({
  at: z.enum(['planStart', 'planEnd', 'month', 'age', 'retirement']),
  month: z.string(),
  year: z.string(),
  age: z.string(),
  memberId: z.string().optional(),
})

const shared = {
  name: z.string(),
  amount: z.string(),
  frequency: z.enum(['monthly', 'yearly', 'weekly', 'biweekly', 'once']),
  /** The month a yearly amount is paid in, from 1, or blank when it is spread over the year. */
  payMonth: z.string(),
  rate: z.string(),
  dates: z.object({ start: dateChoice, end: dateChoice, when: dateChoice }),
}

const incomeFields = z.object({
  ...shared,
  kind: z.enum(['salary', 'other']),
  growth: z.enum(['planSalaryGrowth', 'inflation', 'custom', 'none']),
})

const expenseFields = z.object({
  ...shared,
  category: z.enum(EXPENSE_CATEGORIES),
  growth: z.enum(['planExpenseGrowth', 'custom', 'none']),
})

export type IncomeTyped = z.input<typeof incomeFields>
export type ExpenseTyped = z.input<typeof expenseFields>
/** What the fields of income and expenses have in common. */
export type CashFlowTyped = IncomeTyped | ExpenseTyped

type Problem = { key: 'month' | 'year' | 'age'; message: string }
type Read = { ref: DateRef; problems?: never } | { ref?: never; problems: Problem[] }

/** A choice as a date, or what has to be filled in first. A date left as it was stored is not asked about again. */
function readChoice(choice: DateChoice, plan: PlanDoc, stored?: DateRef): Read {
  const me = plan.members[0]!.id
  const chosen = toRef(choice, me)
  if (stored && chosen && sameDate(chosen, stored)) return { ref: stored }

  const problems: Problem[] = []
  const filled = { ...choice }
  const startMonth = toMonthIndex(plan.startMonth)

  if (choice.at === 'month') {
    const first = Math.floor(startMonth / 12)
    // Years before the plan are read, so that the refusal can say from when a date will do.
    const year = parseWholeNumber(choice.year, 1900, first + MAX_END_AGE)
    const yearError = (error: ParseError) =>
      error === 'empty' ? 'Enter year.' : `Enter a year from ${first} to ${first + MAX_END_AGE}.`
    if (!choice.month) problems.push({ key: 'month', message: 'Enter month.' })
    if (year.ok) filled.year = String(year.value)
    else problems.push({ key: 'year', message: yearError(year.error) })
  } else if (choice.at === 'age') {
    const age = parseWholeNumber(choice.age, 0, MAX_END_AGE)
    const youngest = Math.floor((startMonth - toMonthIndex(plan.members[0]!.birthMonth)) / 12)
    if (age.ok) filled.age = String(age.value)
    else problems.push({ key: 'age', message: wholeAgeError('age', age.error, youngest, MAX_END_AGE) })
  }

  return problems.length ? { problems } : { ref: toRef(filled, me)! }
}

/**
 * Checks what both kinds of item have. Every problem is reported at once, and the result is null when there is one.
 * `stored` is the item being edited, and `end` the date a new one ends at.
 */
function readCashFlow(
  typed: CashFlowTyped,
  context: z.RefinementCtx,
  plan: PlanDoc,
  stored: Income | Expense | null,
  end: DateRef,
) {
  let refused = false
  const refuse = (path: string[], message: string) => {
    refused = true
    context.addIssue({ code: 'custom', path, message })
  }

  const name = typed.name.trim()
  if (!name) refuse(['name'], 'Enter name.')
  else if (name.length > NAME_LIMIT) refuse(['name'], `Use ${NAME_LIMIT} characters or fewer.`)

  const amount = parseMoney(typed.amount)
  if (!amount.ok) refuse(['amount'], moneyError('amount', amount.error))

  let rate = 0
  if (typed.growth === 'custom') {
    const parsed = parsePercent(typed.rate, GROWTH_LIMITS.min, GROWTH_LIMITS.max)
    if (parsed.ok) rate = parsed.value
    else refuse(['rate'], percentError('growth rate', parsed.error, GROWTH_LIMITS))
  }

  const once = typed.frequency === 'once'
  const read = (key: 'start' | 'end' | 'when') => {
    const result = readChoice(typed.dates[key], plan, key === 'end' ? stored?.end : stored?.start)
    for (const problem of result.problems ?? []) refuse(['dates', key, problem.key], problem.message)
    return result.ref
  }
  const starts = read(once ? 'when' : 'start')
  // A one-time amount has no end to show. Its form still holds the one it had, which is stored unchanged.
  const ends = once ? (readChoice(typed.dates.end, plan).ref ?? stored?.end ?? end) : read('end')

  if (starts && ends) {
    const problem = checkDates(plan, { frequency: typed.frequency, start: starts, end: ends }, stored)
    if (problem) refuse(['dates', once ? 'when' : problem.field, 'range'], problem.message)
  }

  if (refused || !amount.ok || !starts || !ends) return null
  const { frequency } = typed
  const payMonth = frequency === 'yearly' && typed.payMonth ? Number(typed.payMonth) : null
  return { name, amountCents: amount.value, frequency, payMonth, rate, start: starts, end: ends }
}

export const incomeSchema = (plan: PlanDoc, stored: Income | null) =>
  incomeFields.transform((typed, context) => {
    const read = readCashFlow(typed, context, plan, stored, { at: 'retirement', memberId: plan.members[0]!.id })
    if (!read) return z.NEVER
    const { rate, ...item } = read
    const growth: Income['growth'] = typed.growth === 'custom' ? { kind: 'custom', rate } : { kind: typed.growth }
    return { ...item, kind: typed.kind, growth }
  })

export const expenseSchema = (plan: PlanDoc, stored: Expense | null) =>
  expenseFields.transform((typed, context) => {
    const read = readCashFlow(typed, context, plan, stored, { at: 'planEnd' })
    if (!read) return z.NEVER
    const { rate, ...item } = read
    const growth: Expense['growth'] = typed.growth === 'custom' ? { kind: 'custom', rate } : { kind: typed.growth }
    return { ...item, category: typed.category, growth }
  })

/** The fields of a stored item, or of a new one that ends at `end`. */
function typedCashFlow(item: Income | Expense | null, end: DateRef) {
  const once = item?.frequency === 'once'
  const startsNow = blankChoice('planStart')

  return {
    name: item?.name ?? '',
    amount: item ? formatAmount(item.amountCents) : '',
    frequency: item?.frequency ?? ('monthly' as const),
    payMonth: String(item?.payMonth ?? ''),
    rate: item?.growth.kind === 'custom' ? formatRate(item.growth.rate) : '',
    dates: {
      start: item && !once ? toChoice(item.start) : startsNow,
      end: toChoice(item?.end ?? end),
      when: item && once ? toChoice(item.start) : blankChoice('month'),
    },
  }
}

export const typedIncome = (plan: PlanDoc, item: Income | null): IncomeTyped => ({
  ...typedCashFlow(item, { at: 'retirement', memberId: plan.members[0]!.id }),
  kind: item?.kind ?? 'salary',
  growth: item?.growth.kind ?? 'planSalaryGrowth',
})

export const typedExpense = (item: Expense | null): ExpenseTyped => ({
  ...typedCashFlow(item, { at: 'planEnd' }),
  category: item?.category ?? 'Other',
  growth: item?.growth.kind ?? 'planExpenseGrowth',
})
