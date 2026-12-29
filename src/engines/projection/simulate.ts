import { growCents, roundCents } from '@/domain/money'
import { openingBalanceCents, type Account, type PlanDoc } from '@/domain/plan'
import { compilePlan, type CompiledItem, type MonthlyReturn } from './compile'
import { createLedger, type DetailLevel, type LedgerEntry } from './ledger'
import { growthFactor } from './rates'

export type { DetailLevel, LedgerEntry, MonthlyReturn }

export const ENGINE_VERSION = 1

export type MonthResult = {
  month: number
  incomeCents: number
  /** Spending that fell due, including any part that could not be covered. */
  spendingCents: number
  shortfallCents: number
  growthCents: number
  feeCents: number
  closingCents: number[]
  netWorthCents: number
  flowIndex: number
  balanceIndex: number
}

export type Shortfall = { month: number; expenseId: string; cents: number }

export type Projection = {
  engineVersion: number
  startMonth: number
  endMonth: number
  birthMonth: number
  retirementMonth: number
  accounts: { id: string; type: Account['type']; name: string }[]
  months: MonthResult[]
  /** Every posting, in order. Empty at the summary level of detail. */
  entries: LedgerEntry[]
  shortfalls: Shortfall[]
  firstShortfallMonth: number | null
}

export type ProjectionOutcome = { ok: true; projection: Projection } | { ok: false; reason: 'too-large' }

const TOO_LARGE: ProjectionOutcome = { ok: false, reason: 'too-large' }

/** The amount an item posts in a month. It can be too large to be exact, which the caller checks. */
function amountDue(item: CompiledItem, month: number): number {
  if (month < item.start || month >= item.end) return 0
  const cents = item.amounts[month % 12]!
  return cents === 0 ? 0 : growCents(cents, item.growthRate, month - item.baseMonth)
}

export function simulatePlan(
  plan: PlanDoc,
  options: { monthlyReturn?: MonthlyReturn; detail?: DetailLevel } = {},
): ProjectionOutcome {
  const compiled = compilePlan(plan)
  const monthlyReturn = options.monthlyReturn ?? compiled.monthlyReturn
  const ledger = createLedger(plan.accounts.map(openingBalanceCents), options.detail ?? 'full')
  const inflation = plan.assumptions.inflation.value

  const months: MonthResult[] = []
  const shortfalls: Shortfall[] = []
  // Everything moved so far. While it is exact, so is every total over any span of months.
  let movedCents = 0

  for (let month = compiled.startMonth; month < compiled.endMonth; month++) {
    const k = month - compiled.startMonth

    let incomeCents = 0
    for (const item of compiled.incomes) {
      const cents = amountDue(item, month)
      if (!Number.isSafeInteger(cents)) return TOO_LARGE
      if (cents === 0) continue
      ledger.post({ month, from: 'income', to: compiled.incomeAccount, cents, kind: 'income', sourceId: item.id })
      incomeCents += cents
    }

    let spendingCents = 0
    let shortfallCents = 0
    for (const item of compiled.expenses) {
      let unpaid = amountDue(item, month)
      if (!Number.isSafeInteger(unpaid)) return TOO_LARGE
      spendingCents += unpaid
      for (const from of compiled.drawOrder) {
        const cents = Math.min(ledger.balances[from]!, unpaid)
        if (cents === 0) continue
        ledger.post({ month, from, to: 'expense', cents, kind: 'expense', sourceId: item.id })
        unpaid -= cents
      }
      // Not borrowed and not carried forward.
      if (unpaid > 0) {
        shortfalls.push({ month, expenseId: item.id, cents: unpaid })
        shortfallCents += unpaid
      }
    }

    let growthCents = 0
    let feeCents = 0
    for (let account = 0; account < plan.accounts.length; account++) {
      const change = roundCents(ledger.balances[account]! * monthlyReturn(account, k))
      if (!Number.isSafeInteger(change)) return TOO_LARGE
      const earned = Math.max(change, -ledger.balances[account]!)
      if (earned > 0) {
        ledger.post({ month, from: 'market', to: account, cents: earned, kind: 'growth', sourceId: null })
      } else if (earned < 0) {
        ledger.post({ month, from: account, to: 'market', cents: -earned, kind: 'growth', sourceId: null })
      }
      growthCents += earned

      const fee = roundCents(ledger.balances[account]! * compiled.monthlyFeeRates[account]!)
      if (!Number.isSafeInteger(fee)) return TOO_LARGE
      if (fee > 0) ledger.post({ month, from: account, to: 'fee', cents: fee, kind: 'fee', sourceId: null })
      feeCents += fee
    }

    const netWorthCents = ledger.balances.reduce((sum, balance) => sum + balance, 0)
    movedCents += incomeCents + spendingCents + Math.abs(growthCents) + feeCents
    if (![netWorthCents, movedCents, ...ledger.balances].every(Number.isSafeInteger)) return TOO_LARGE

    months.push({
      month,
      incomeCents,
      spendingCents,
      shortfallCents,
      growthCents,
      feeCents,
      closingCents: [...ledger.balances],
      netWorthCents,
      flowIndex: growthFactor(inflation, k),
      balanceIndex: growthFactor(inflation, k + 1),
    })
  }

  return {
    ok: true,
    projection: {
      engineVersion: ENGINE_VERSION,
      startMonth: compiled.startMonth,
      endMonth: compiled.endMonth,
      birthMonth: compiled.birthMonth,
      retirementMonth: compiled.retirementMonth,
      accounts: plan.accounts.map(({ id, type, name }) => ({ id, type, name })),
      months,
      entries: ledger.entries,
      shortfalls,
      firstShortfallMonth: shortfalls[0]?.month ?? null,
    },
  }
}
