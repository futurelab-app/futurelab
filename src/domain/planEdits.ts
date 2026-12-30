import { accountType, isCash } from './accountTypes'
import { openingBalanceCents, type Account, type Contribution, type LeftoverChoice, type PlanDoc } from './plan'

/** The account income is paid into. */
export const receivingAccount = (plan: PlanDoc): Account => plan.accounts.find(isCash)!

/** While nobody entered it, the amount of cash to keep is the balance of the account that receives income. */
function followReceiving(before: PlanDoc, next: PlanDoc): PlanDoc {
  const was = receivingAccount(before)
  const now = receivingAccount(next)
  if (next.cashToKeep.source !== 'default' || !now) return next
  if (was?.id === now.id && openingBalanceCents(was) === openingBalanceCents(now)) return next
  return { ...next, cashToKeep: { value: openingBalanceCents(now), source: 'default' } }
}

/** Whether money that is left over can be saved into an account of this type. */
export function takesLeftOver({ type }: Pick<Account, 'type'>): boolean {
  const { savingsFrom, savingsChoice } = accountType(type)
  return savingsFrom === 'leftover' || savingsChoice
}

const getsLeftOver = ({ leftover }: PlanDoc, id: string) => leftover?.to === 'account' && leftover.accountId === id

/** Whether an account that is chosen for leftover money cannot take it once it has this type. */
export const dropsLeftOver = (plan: PlanDoc, account: Pick<Account, 'id' | 'type'>) =>
  getsLeftOver(plan, account.id) && !takesLeftOver(account)

/**
 * Replaces the account with the same id, or adds it at the end. The choice of it as the place for leftover money goes
 * when its type cannot take any.
 */
export function putAccount(plan: PlanDoc, account: Account): PlanDoc {
  const known = plan.accounts.some(({ id }) => id === account.id)
  return followReceiving(plan, {
    ...plan,
    accounts: known
      ? plan.accounts.map((other) => (other.id === account.id ? account : other))
      : [...plan.accounts, account],
    leftover: dropsLeftOver(plan, account) ? null : plan.leftover,
  })
}

/** Removes the account with its saving, and the choice of it as the place for leftover money. */
export function removeAccount(plan: PlanDoc, id: string): PlanDoc {
  return followReceiving(plan, {
    ...plan,
    accounts: plan.accounts.filter((account) => account.id !== id),
    contributions: plan.contributions.filter((contribution) => contribution.accountId !== id),
    leftover: getsLeftOver(plan, id) ? null : plan.leftover,
  })
}

/**
 * Stores the one saving of an account where the old one was, or at the end, and removes it for null. Only a saving from
 * pay into a type that offers a match keeps one.
 */
export function putContribution(plan: PlanDoc, accountId: string, contribution: Contribution | null): PlanDoc {
  const account = plan.accounts.find(({ id }) => id === accountId)
  if (!contribution || !account) {
    return { ...plan, contributions: plan.contributions.filter((other) => other.accountId !== accountId) }
  }
  const matched = contribution.from === 'paycheck' && accountType(account.type).matchOffered
  const stored = { ...contribution, accountId, match: matched ? contribution.match : null }
  const known = plan.contributions.some((other) => other.accountId === accountId)
  return {
    ...plan,
    contributions: known
      ? plan.contributions.map((other) => (other.accountId === accountId ? stored : other))
      : [...plan.contributions, stored],
  }
}

/** Whether the income a saving stops with was deleted, which leaves the saving out of the projection. */
export const lostIncome = (plan: PlanDoc, { incomeId }: Contribution) =>
  incomeId !== null && !plan.incomes.some(({ id }) => id === incomeId)

/** Whether a saving takes part: not one into the account the pay arrives in, and not one whose income was deleted. */
export const counted = (plan: PlanDoc, saving: Contribution) =>
  saving.accountId !== receivingAccount(plan).id && !lostIncome(plan, saving)

/** The savings from what is left that the projection fills, in the order it fills them. */
export const leftoverSavings = (plan: PlanDoc): Contribution[] =>
  plan.contributions.filter((saving) => saving.from === 'leftover' && counted(plan, saving))

/** Swaps a saving from what is left with the one before or after it. Savings from pay have no order to change. */
export function moveContribution(plan: PlanDoc, id: string, direction: 'up' | 'down'): PlanDoc {
  const order = leftoverSavings(plan)
  const from = order.findIndex((saving) => saving.id === id)
  const moved = order[from]
  const other = order[from + (direction === 'up' ? -1 : 1)]
  if (!moved || !other) return plan
  return {
    ...plan,
    contributions: plan.contributions.map((saving) => {
      if (saving === moved) return other
      return saving === other ? moved : saving
    }),
  }
}

/** Sets the amount of cash to keep, or with null puts back the default, the balance of the receiving account. */
export function setCashToKeep(plan: PlanDoc, cents: number | null): PlanDoc {
  const cashToKeep: PlanDoc['cashToKeep'] =
    cents === null
      ? { value: openingBalanceCents(receivingAccount(plan)), source: 'default' }
      : { value: cents, source: 'entered' }
  return { ...plan, cashToKeep }
}

/** The account leftover money is put in, or null when it stays in cash. */
export function leftoverAccount(plan: PlanDoc): Account | null {
  const choice = plan.leftover
  if (choice?.to !== 'account' || choice.accountId === receivingAccount(plan).id) return null
  return plan.accounts.find(({ id }) => id === choice.accountId) ?? null
}

export function setLeftover(plan: PlanDoc, choice: LeftoverChoice | null): PlanDoc {
  return { ...plan, leftover: choice }
}
