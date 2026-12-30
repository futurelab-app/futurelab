import { accountType, isCash } from '@/domain/accountTypes'
import { toMonthIndex } from '@/domain/months'
import { openingBalanceCents, type Contribution, type Frequency, type Income, type PlanDoc } from '@/domain/plan'
import { counted, leftoverAccount, leftoverSavings, lostIncome, receivingAccount } from '@/domain/planEdits'
import { paidAtOnce } from '@/domain/planRules'
import { compilePlan } from '@/engines/projection/compile'
import { amountDue } from '@/engines/projection/rates'
import { leftoverPostings, paycheckPostings } from '@/engines/projection/savings'
import { formatMoney, formatMonth, formatRate } from '@/shared/format'

export { lostIncome }

export const savingOf = (plan: PlanDoc, accountId: string): Contribution | null =>
  plan.contributions.find((saving) => saving.accountId === accountId) ?? null

const PER_YEAR: Record<Frequency, number> = { monthly: 12, yearly: 1, weekly: 52, biweekly: 26, once: 1 }

/** Whether a set amount saved asks for more in a year than the income pays. */
export const paysMore = (saved: { cents: number; frequency: Frequency }, income: Income) =>
  saved.cents * PER_YEAR[saved.frequency] > income.amountCents * PER_YEAR[income.frequency]

/** What the account gets in the plan's first month, or null when the saving posts nothing then. */
function firstMonth(plan: PlanDoc, accountId: string) {
  const compiled = compilePlan(plan)
  const month = compiled.startMonth
  const account = plan.accounts.findIndex(({ id }) => id === accountId)
  const pay = compiled.incomes.map((item) => amountDue(item, month))
  const fromPay = paycheckPostings(compiled.paycheckSavings, compiled.matches, month, pay)
  // What is left is not known here, so nothing limits these and each is the amount entered.
  const fromLeft = leftoverPostings(compiled.leftoverSavings, month, pay, Number.MAX_SAFE_INTEGER)
  if (!fromPay || !fromLeft) return null

  const yours = [...fromPay.saved, ...fromLeft].find((posting) => posting.account === account)?.cents
  const employer = fromPay.matched.find((posting) => posting.account === account)?.cents ?? null
  return yours ? { yours, employer } : null
}

/** Whether a saving comes out of pay that arrives at once, so that one month says nothing about the others. */
function savedAtOnce(plan: PlanDoc, saving: Contribution | null): boolean {
  const income = plan.incomes.find(({ id }) => id === saving?.incomeId)
  if (!saving || !income || !paidAtOnce(income)) return false
  return saving.from === 'paycheck' || saving.amount.kind === 'percent'
}

/** "About $1,000 a month from you and $500 from your employer." */
export function echoLine(plan: PlanDoc, accountId: string): string | null {
  if (savedAtOnce(plan, savingOf(plan, accountId))) return null
  const month = firstMonth(plan, accountId)
  if (!month) return null
  const employer = month.employer === null ? '' : ` and ${formatMoney(month.employer)} from your employer`
  return `About ${formatMoney(month.yours)} a month from you${employer}.`
}

/** "A", "A and B" or "A, B and C". */
export const joinNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** For each account whose saving another account's match counts, the name of that account. */
function countedElsewhere(plan: PlanDoc): Map<string, string> {
  const { paycheckSavings, matches } = compilePlan(plan)
  const counted = new Map<string, string>()
  for (const match of matches) {
    for (const position of match.counted) {
      const saver = paycheckSavings[position]!.account
      if (saver !== match.account) counted.set(plan.accounts[saver]!.id, plan.accounts[match.account]!.name)
    }
  }
  return counted
}

/**
 * How the matches share the savings of one salary, as it concerns one account. Empty unless two or more workplace
 * accounts take savings from that salary.
 */
export function splitHelpers(plan: PlanDoc, accountId: string): string[] {
  const { paycheckSavings, matches } = compilePlan(plan)
  const index = plan.accounts.findIndex(({ id }) => id === accountId)
  const workplace = (account: number) => accountType(plan.accounts[account]!.type).workplace
  const mine = paycheckSavings.find((saving) => saving.account === index)
  if (!mine || !workplace(index)) return []

  const sharing = paycheckSavings
    .filter((saving) => saving.income === mine.income && workplace(saving.account))
    .map((saving) => saving.account)
    .sort((a, b) => a - b)
  const matched = sharing.filter((account) => matches.some((match) => match.account === account))
  if (sharing.length < 2 || matched.length === 0) return []

  const names = (accounts: number[]) => joinNames(accounts.map((account) => plan.accounts[account]!.name))
  const first = matched[0]!
  if (matched.length === 1) {
    if (first !== index) {
      return [
        `Your saving here already counts toward the match on ${names([first])}. ` +
          'Leave blank unless your employer matches this account separately.',
      ]
    }
    const others = names(sharing.filter((account) => account !== index))
    const salary = plan.incomes[mine.income]!.name
    return [`This match also counts what you save from ${salary} into ${others}. Enter it on one account only.`]
  }
  const unmatched = sharing.filter((account) => !matched.includes(account))
  return [
    "Each match counts only its own account's saving.",
    ...(unmatched.length ? [`Saving in ${names(unmatched)} counts toward the match on ${names([first])}.`] : []),
  ]
}

/** The names of the accounts whose savings stop with an income, in the order of the list. */
export function savingsStoppingWith(plan: PlanDoc, incomeId: string): string[] {
  const receiving = receivingAccount(plan).id
  return plan.accounts
    .filter(({ id }) => id !== receiving && savingOf(plan, id)?.incomeId === incomeId)
    .map(({ name }) => name)
}

const EVERY = { monthly: 'a month', yearly: 'a year', weekly: 'every week', biweekly: 'every two weeks' }

/** What the row of an account says about its saving. */
export function rowLines(plan: PlanDoc, accountId: string): string[] {
  const saving = savingOf(plan, accountId)
  // Money is not added to the account it arrives in.
  if (!saving || receivingAccount(plan).id === accountId) return []
  if (lostIncome(plan, saving)) return ['Not counted: choose the income again.']

  const { amount, match, from } = saving
  const you =
    amount.kind === 'percent'
      ? `${formatRate(amount.share)}% of salary`
      : `${formatMoney(amount.cents)} ${EVERY[amount.frequency]}`
  const lines = [`You add ${you}`]
  const type = plan.accounts.find(({ id }) => id === accountId)!.type
  if (match && from === 'paycheck' && accountType(type).matchOffered) {
    lines.push(`Employer adds ${formatRate(match.rate)}% of that`)
  }
  const holder = countedElsewhere(plan).get(accountId)
  if (holder) lines.push(`Counted in the match on ${holder}`)
  return lines
}

type OrderedSaving = {
  id: string
  /** The account's. */
  name: string
  /** "10% of Salary" or "$500 a month". */
  amount: string
}

export type SavingsOrderView = {
  fromPay: OrderedSaving[]
  /** Null when nothing comes out of pay in the plan's first month. */
  payTotal: string | null
  /** Whether the savings from one salary ask for more than it pays. */
  overPay: boolean
  /** In the order they are filled, after the amount of cash to keep. */
  fromRest: OrderedSaving[]
  keep: { helper: string; note: string | undefined }
  /** Where anything still left goes. */
  rest: string
}

function ordered(plan: PlanDoc, { id, accountId, incomeId, amount }: Contribution): OrderedSaving {
  return {
    id,
    name: plan.accounts.find((account) => account.id === accountId)!.name,
    amount:
      amount.kind === 'amount'
        ? `${formatMoney(amount.cents)} ${EVERY[amount.frequency]}`
        : `${formatRate(amount.share)}% of ${plan.incomes.find((income) => income.id === incomeId)!.name}`,
  }
}

/** What comes out of regular pay in the plan's first month, without what an employer adds. */
function fromPayNow(plan: PlanDoc): number {
  const { startMonth, incomes, paycheckSavings, matches } = compilePlan(plan)
  const pay = incomes.map((item) => amountDue(item, startMonth))
  const posted = paycheckPostings(paycheckSavings, matches, startMonth, pay)
  const monthly = posted?.saved.filter(({ account }) => !savedAtOnce(plan, savingOf(plan, plan.accounts[account]!.id)))
  return monthly?.reduce((total, { cents }) => total + cents, 0) ?? 0
}

function asksMoreThanPay(plan: PlanDoc, savings: readonly Contribution[]): boolean {
  return plan.incomes.some((income) => {
    const yearly = income.amountCents * PER_YEAR[income.frequency]
    const asked = savings
      .filter((saving) => saving.incomeId === income.id)
      .reduce((total, { amount }) => {
        const cents = amount.kind === 'percent' ? amount.share * yearly : amount.cents * PER_YEAR[amount.frequency]
        return total + cents
      }, 0)
    return Math.round(asked) > yearly
  })
}

function keepView(plan: PlanDoc, others: number): SavingsOrderView['keep'] {
  const receiving = receivingAccount(plan)
  const holds = openingBalanceCents(receiving)
  const helper = [
    'Money left over refills cash to this amount first.',
    'Spending can still use cash below it.',
    `In today's dollars (${formatMonth(toMonthIndex(plan.startMonth))}); it rises with inflation.`,
    `It starts at the balance of ${receiving.name}.`,
    plan.accounts.filter(isCash).length > 1 && `Only ${receiving.name} counts.`,
  ]
  const note = [
    plan.cashToKeep.value > holds &&
      `${receiving.name} holds ${formatMoney(holds)} at the plan start. ` +
        'Money left over goes there until it reaches this amount.',
    others === 0 && !leftoverAccount(plan) && 'This changes nothing while all leftover money stays in cash.',
  ]
  return { helper: helper.filter(Boolean).join(' '), note: note.filter(Boolean).join(' ') || undefined }
}

/** The one list of where new money goes, or null while there is no saving and nothing was chosen. */
export function savingsOrderView(plan: PlanDoc): SavingsOrderView | null {
  const fromPay = plan.contributions.filter((saving) => saving.from === 'paycheck' && counted(plan, saving))
  const fromRest = leftoverSavings(plan)
  if (!fromPay.length && !fromRest.length && !plan.leftover) return null

  const taken = fromPayNow(plan)
  return {
    fromPay: fromPay.map((saving) => ordered(plan, saving)),
    payTotal: taken > 0 ? `About ${formatMoney(taken)} a month in total.` : null,
    overPay: asksMoreThanPay(plan, fromPay),
    fromRest: fromRest.map((saving) => ordered(plan, saving)),
    keep: keepView(plan, fromRest.length),
    rest: plan.leftover ? (leftoverAccount(plan)?.name ?? 'Keep in cash') : 'Not chosen yet, stays in cash',
  }
}
