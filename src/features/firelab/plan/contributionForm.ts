import { accountType, isCash, type AccountType, type AccountTypeId, type SavingsFrom } from '@/domain/accountTypes'
import {
  GROWTH_LIMITS,
  MATCH_RATE_LIMITS,
  SHARE_LIMITS,
  type Account,
  type Contribution,
  type Income,
  type PlanDoc,
} from '@/domain/plan'
import { putAccount, putContribution, receivingAccount } from '@/domain/planEdits'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError } from '@/shared/inputs/errorText'
import { parseMoney, parsePercent } from '@/shared/parse'
import { lostIncome, paysMore, savingOf } from '../services/contributionView'

export const savingFields = z.object({
  how: z.enum(['nothing', 'percent', 'amount']),
  /** Where the money comes from, or blank for the source of the account's type. */
  from: z.enum(['', 'paycheck', 'leftover']),
  share: z.string(),
  salary: z.string(),
  amount: z.string(),
  frequency: z.enum(['monthly', 'yearly', 'weekly', 'biweekly']),
  growth: z.enum(['inflation', 'custom', 'none']),
  rate: z.string(),
  stops: z.string(),
  matchRate: z.string(),
  upToShare: z.string(),
})

export type SavingTyped = z.input<typeof savingFields>

/** The fields of the account form that the questions about a saving read. */
export type WithSaving = { type: string; name: string; saving: SavingTyped }

/** A saving from what is left that no income stops. */
export const NEVER = 'never'

/** Stands for the id of an account that is not saved yet. */
const NEW_ACCOUNT = 'new-account'

export const takes = (type: AccountType, from: SavingsFrom) => type.savingsChoice || type.savingsFrom === from

/** Where the money comes from: the choice made, while the type offers it. */
export function sourceOf(type: AccountType, chosen: SavingTyped['from'], hasSalary: boolean): SavingsFrom {
  if (chosen && takes(type, chosen)) return chosen
  // A source nobody chose must not be one that cannot be chosen.
  return !hasSalary && type.savingsChoice ? 'leftover' : type.savingsFrom
}

/** The salaries a saving can stop with. The income it names stays listed, whatever kind it has become. */
export const salaries = (plan: PlanDoc, stored: Contribution | null): Income[] =>
  plan.incomes.filter((income) => income.kind === 'salary' || income.id === stored?.incomeId)

export const dropsPaySaving = (stored: Contribution, type: AccountType) =>
  stored.from === 'paycheck' && !takes(type, 'paycheck')

/** The account as the form has it, as far as it decides what can be saved into it. */
export function draftAccount(plan: PlanDoc, account: Account | null, type: AccountTypeId, name: string): Account {
  const unsaved = {
    id: NEW_ACCOUNT,
    ownerId: plan.members[0]!.id,
    openingCents: 0,
    annualReturn: null,
    annualFee: null,
    balanceMonth: null,
  }
  return { ...(account ?? unsaved), type, name: name.trim() || accountType(type).label }
}

export const receivesPay = (plan: PlanDoc, account: Account) =>
  isCash(account) && receivingAccount(putAccount(plan, account)).id === account.id

/** The plan as it would be once saved. */
export const draftPlan = (plan: PlanDoc, account: Account, saving: Contribution | null) =>
  putContribution(putAccount(plan, account), account.id, saving)

type Read<Value> = { value: Value; error?: never } | { value?: never; error: string }

export function readShare(text: string): Read<number> {
  const parsed = parsePercent(text, SHARE_LIMITS.min, SHARE_LIMITS.max)
  return parsed.ok ? parsed : { error: 'Enter a percentage from 0 to 100.' }
}

export function readSavedCents(text: string): Read<number> {
  const parsed = parseMoney(text)
  if (parsed.ok) return parsed
  const unreadable = parsed.error === 'empty' || parsed.error === 'notANumber'
  return { error: unreadable ? 'Enter an amount such as 500.' : moneyError('amount', parsed.error) }
}

/** Blank is no match, and so is 0. */
export function readMatchRate(text: string): Read<number> {
  if (!text.trim()) return { value: 0 }
  const parsed = parsePercent(text, MATCH_RATE_LIMITS.min, MATCH_RATE_LIMITS.max)
  return parsed.ok ? parsed : { error: 'Enter a percentage from 0 to 200.' }
}

/** Blank is no limit. */
export function readUpToShare(text: string): Read<number | null> {
  if (!text.trim()) return { value: null }
  const parsed = parsePercent(text, SHARE_LIMITS.min, SHARE_LIMITS.max)
  return parsed.ok ? parsed : { error: 'Enter a percentage from 0 to 100.' }
}

export function readSavingRate(text: string): Read<number> {
  const parsed = parsePercent(text, GROWTH_LIMITS.min, GROWTH_LIMITS.max)
  return parsed.ok ? parsed : { error: percentError('growth rate', parsed.error, GROWTH_LIMITS) }
}

export type Problem = { field: keyof SavingTyped; message: string }

type Context = { plan: PlanDoc; type: AccountType; stored: Contribution | null }

/**
 * The answers as the saving to store, and what has to be corrected first. Null stores none. An answer that cannot be
 * read counts as nothing, so that the rest can be followed while it is being typed.
 */
export function readSaving(
  typed: SavingTyped,
  { plan, type, stored }: Context,
): { saving: Contribution | null; problems: Problem[] } {
  const problems: Problem[] = []
  if (typed.how === 'nothing') return { saving: null, problems }

  const paid = salaries(plan, stored)
  const from = sourceOf(type, typed.from, paid.length > 0)
  const percent = typed.how === 'percent'

  if ((percent || from === 'paycheck') && paid.length === 0) {
    // With its salaries deleted the question cannot be answered, and the saving waits for one.
    if (stored && stored.incomeId !== null && stored.from === from) return { saving: stored, problems }
    return { saving: null, problems: [{ field: 'how', message: 'Add a salary under Income first.' }] }
  }

  function take<Value>(field: keyof SavingTyped, read: Read<Value>, otherwise: Value): Value {
    if (read.error === undefined) return read.value
    problems.push({ field, message: read.error })
    return otherwise
  }

  let income: Income | undefined
  let incomeId: string | null = null
  if (percent || from === 'paycheck') {
    const asked = paid.length > 1 || (!!stored && lostIncome(plan, stored))
    income = asked ? paid.find(({ id }) => id === typed.salary) : paid[0]
    if (!income) problems.push({ field: 'salary', message: 'Choose a salary.' })
    incomeId = income?.id ?? ''
  } else if (typed.stops !== NEVER) {
    const chosen = plan.incomes.find(({ id }) => id === typed.stops)
    if (!chosen) problems.push({ field: 'stops', message: 'Choose an income.' })
    incomeId = chosen?.id ?? null
  }

  let amount: Contribution['amount']
  if (percent) {
    amount = { kind: 'percent', share: take('share', readShare(typed.share), 0) }
  } else {
    const cents = take('amount', readSavedCents(typed.amount), 0)
    const { frequency } = typed
    const rate = typed.growth === 'custom' ? take('rate', readSavingRate(typed.rate), 0) : 0
    const growth = typed.growth === 'custom' ? { kind: typed.growth, rate } : { kind: typed.growth }
    amount = { kind: 'amount', cents, frequency, growth }
    if (from === 'paycheck' && income && paysMore({ cents, frequency }, income)) {
      problems.push({ field: 'amount', message: `This is more than ${income.name} pays.` })
    }
  }

  let match: Contribution['match'] = null
  if (from === 'paycheck' && type.matchOffered) {
    const rate = take('matchRate', readMatchRate(typed.matchRate), 0)
    // The limit is asked for only once a match is entered.
    const upToShare = typed.matchRate.trim() ? take('upToShare', readUpToShare(typed.upToShare), null) : null
    match = rate > 0 ? { rate, upToShare } : null
  }

  return { saving: { id: stored?.id ?? '', accountId: '', from, incomeId, amount, match }, problems }
}

/** The fields of the stored saving of an account, or of none. */
export function typedSaving(plan: PlanDoc, account: Account | null): SavingTyped {
  const stored = account && savingOf(plan, account.id)
  const lost = !!stored && lostIncome(plan, stored)
  // An income that was deleted has to be chosen again, so no other one takes its place.
  const first = lost ? '' : salaries(plan, stored)[0]?.id
  const blank: SavingTyped = {
    how: 'nothing',
    from: '',
    share: '',
    salary: first ?? '',
    amount: '',
    frequency: 'monthly',
    growth: 'inflation',
    rate: '',
    stops: first ?? NEVER,
    matchRate: '',
    upToShare: '',
  }
  if (!stored) return blank

  const { amount, match, incomeId, from } = stored
  return {
    ...blank,
    how: amount.kind,
    from,
    salary: lost ? '' : (incomeId ?? blank.salary),
    stops: lost ? '' : (incomeId ?? NEVER),
    ...(amount.kind === 'percent'
      ? { share: formatRate(amount.share) }
      : {
          amount: formatAmount(amount.cents),
          frequency: amount.frequency,
          growth: amount.growth.kind,
          rate: amount.growth.kind === 'custom' ? formatRate(amount.growth.rate) : '',
        }),
    matchRate: match ? formatRate(match.rate) : '',
    upToShare: match && match.upToShare !== null ? formatRate(match.upToShare) : '',
  }
}
