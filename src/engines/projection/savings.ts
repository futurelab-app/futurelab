import { accountType } from '@/domain/accountTypes'
import { shareCents } from '@/domain/money'
import type { Account, Match } from '@/domain/plan'
import { amountDue, type CompiledItem } from './rates'

export type SavingAmount = { kind: 'percent'; share: number } | { kind: 'amount'; schedule: CompiledItem }

/** A contribution with its account, income and amount resolved. */
export type CompiledSaving = {
  /** The contribution's. */
  id: string
  account: number
  /** The position of its income, or null for a set amount that runs to the end of the plan. */
  income: number | null
  amount: SavingAmount
}

export type PaycheckSaving = CompiledSaving & { income: number; match: Match | null }

export type CompiledMatch = {
  /** The contribution that holds it. */
  id: string
  account: number
  income: number
  rate: number
  upToShare: number | null
  /** The positions, among the paycheck savings, of those it counts. */
  counted: number[]
}

export type Posting = { id: string; account: number; cents: number }

/**
 * Each match counts its own saving. A match on a workplace account also counts the workplace savings from the same
 * salary that have no match, and the first matched account in the list takes them.
 */
export function compileMatches(accounts: readonly Account[], savings: readonly PaycheckSaving[]): CompiledMatch[] {
  const held = savings.map((saving, position) => {
    const type = accountType(accounts[saving.account]!.type)
    return { ...saving, position, workplace: type.workplace, match: type.matchOffered ? saving.match : null }
  })
  const unclaimed = new Set(held.filter((saving) => saving.workplace && !saving.match))
  const counted = new Map<number, number[]>()

  for (const holder of held.filter((saving) => saving.match).sort((a, b) => a.account - b.account)) {
    const others = holder.workplace ? [...unclaimed].filter((other) => other.income === holder.income) : []
    others.forEach((other) => unclaimed.delete(other))
    counted.set(holder.position, [holder.position, ...others.map((other) => other.position)])
  }

  return held.flatMap(({ id, account, income, match, position }) =>
    match ? [{ id, account, income, ...match, counted: counted.get(position)! }] : [],
  )
}

/** What a saving asks for in a month. `pay` is what each income posted in it. */
function wantedCents(saving: CompiledSaving, month: number, pay: readonly number[]): number {
  if (saving.amount.kind === 'amount') return amountDue(saving.amount.schedule, month)
  return shareCents(pay[saving.income!]!, saving.amount.share)
}

/**
 * What each paycheck saving and each match posts in a month, in the order of the savings. Null when a figure is too
 * large to be exact.
 */
export function paycheckPostings(
  savings: readonly PaycheckSaving[],
  matches: readonly CompiledMatch[],
  month: number,
  pay: readonly number[],
): { saved: Posting[]; matched: Posting[] } | null {
  const payLeft = [...pay]
  const saved: Posting[] = []
  for (const saving of savings) {
    const wanted = wantedCents(saving, month, pay)
    if (!Number.isSafeInteger(wanted)) return null
    const cents = Math.min(wanted, payLeft[saving.income]!)
    payLeft[saving.income]! -= cents
    saved.push({ id: saving.id, account: saving.account, cents })
  }

  const matched = matches.map(({ id, account, income, rate, upToShare, counted }) => {
    const total = counted.reduce((sum, position) => sum + saved[position]!.cents, 0)
    const limited = upToShare === null ? total : Math.min(total, shareCents(pay[income]!, upToShare))
    return { id, account, cents: shareCents(limited, rate) }
  })
  return matched.every((match) => Number.isSafeInteger(match.cents)) ? { saved, matched } : null
}

/**
 * What each saving from what is left posts in a month, in the order of the savings: each takes what it asks for from
 * `available`, or what remains of it. Null when a figure is too large to be exact.
 */
export function leftoverPostings(
  savings: readonly CompiledSaving[],
  month: number,
  pay: readonly number[],
  available: number,
): Posting[] | null {
  let open = available
  const saved: Posting[] = []
  for (const saving of savings) {
    const wanted = wantedCents(saving, month, pay)
    if (!Number.isSafeInteger(wanted)) return null
    const cents = Math.min(wanted, open)
    open -= cents
    saved.push({ id: saving.id, account: saving.account, cents })
  }
  return saved
}
