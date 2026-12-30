import { growCents, interestCents, roundCents } from '@/domain/money'
import { openingBalanceCents, type Account, type Loan, type PlanDoc, type Property } from '@/domain/plan'
import { compilePlan, type MonthlyReturn } from './compile'
import { createLedger, type DetailLevel, type LedgerEntry, type Pool } from './ledger'
import { amountDue, growthFactor } from './rates'
import { leftoverPostings, paycheckPostings } from './savings'

export type { DetailLevel, LedgerEntry, MonthlyReturn }

export const ENGINE_VERSION = 2

export type MonthResult = {
  month: number
  incomeCents: number
  /** What the employer added to accounts. It is not income. */
  matchCents: number
  /** Loan payments that fell due, including any part that could not be covered. */
  loanPaymentCents: number
  /** Spending that fell due, including any part that could not be covered. */
  spendingCents: number
  /** All savings posted, of which these came from pay. */
  savedCents: number
  paycheckSavedCents: number
  /** Money left over that brought cash back to the amount to keep. */
  refillCents: number
  /** Money still left after all savings. */
  restCents: number
  /** Of loan payments and spending together. */
  shortfallCents: number
  interestCents: number
  /** What property gained, less what it lost. */
  valueChangeCents: number
  growthCents: number
  feeCents: number
  /** One figure for each account. */
  closingCents: number[]
  /** What is still owed on each loan, as a positive amount. */
  owedCents: number[]
  /** The value of each property. */
  propertyCents: number[]
  /** Accounts and property, less debts. */
  netWorthCents: number
  flowIndex: number
  balanceIndex: number
}

export type Shortfall = { month: number; kind: 'expense' | 'loan'; sourceId: string; cents: number }

export type Projection = {
  engineVersion: number
  startMonth: number
  endMonth: number
  birthMonth: number
  retirementMonth: number
  accounts: { id: string; type: Account['type']; name: string }[]
  loans: { id: string; kind: Loan['kind']; name: string }[]
  properties: { id: string; kind: Property['kind']; name: string }[]
  months: MonthResult[]
  /** Every posting, in order. Empty at the summary level of detail. */
  entries: LedgerEntry[]
  shortfalls: Shortfall[]
  firstShortfallMonth: number | null
}

export type ProjectionOutcome = { ok: true; projection: Projection } | { ok: false; reason: 'too-large' }

const TOO_LARGE: ProjectionOutcome = { ok: false, reason: 'too-large' }

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

export function simulatePlan(
  plan: PlanDoc,
  options: { monthlyReturn?: MonthlyReturn; detail?: DetailLevel } = {},
): ProjectionOutcome {
  const compiled = compilePlan(plan)
  const monthlyReturn = options.monthlyReturn ?? compiled.monthlyReturn
  const accountCount = plan.accounts.length
  const propertyStart = accountCount + plan.loans.length
  const ledger = createLedger(
    [
      ...plan.accounts.map((account) => ({ balanceCents: openingBalanceCents(account), debt: false })),
      // 0 - x, so that a loan with nothing owed is never negative zero.
      ...plan.loans.map((loan) => ({ balanceCents: 0 - loan.balanceCents, debt: true })),
      ...plan.properties.map((property) => ({ balanceCents: property.valueCents, debt: false })),
    ],
    options.detail ?? 'full',
  )
  const inflation = plan.assumptions.inflation.value

  const months: MonthResult[] = []
  const shortfalls: Shortfall[] = []
  // Everything moved so far. While it is exact, so is every total over any span of months.
  let movedCents = 0

  /** Pays from the accounts in the order they are drawn, and returns what none of them could cover. */
  function pay(month: number, due: number, to: Pool, kind: 'expense' | 'loanPayment', sourceId: string): number {
    let unpaid = due
    for (const from of compiled.drawOrder) {
      const cents = Math.min(ledger.balances[from]!, unpaid)
      if (cents === 0) continue
      ledger.post({ month, from, to, cents, kind, sourceId })
      unpaid -= cents
    }
    return unpaid
  }

  for (let month = compiled.startMonth; month < compiled.endMonth; month++) {
    const k = month - compiled.startMonth

    let incomeCents = 0
    const incomePosted: number[] = []
    for (const item of compiled.incomes) {
      const cents = amountDue(item, month)
      if (!Number.isSafeInteger(cents)) return TOO_LARGE
      incomePosted.push(cents)
      if (cents === 0) continue
      ledger.post({ month, from: 'income', to: compiled.incomeAccount, cents, kind: 'income', sourceId: item.id })
      incomeCents += cents
    }

    const fromPay = paycheckPostings(compiled.paycheckSavings, compiled.matches, month, incomePosted)
    if (fromPay === null) return TOO_LARGE
    let paycheckSavedCents = 0
    for (const { id, account, cents } of fromPay.saved) {
      if (cents === 0) continue
      ledger.post({ month, from: compiled.incomeAccount, to: account, cents, kind: 'contribution', sourceId: id })
      paycheckSavedCents += cents
    }
    let matchCents = 0
    for (const { id, account, cents } of fromPay.matched) {
      if (cents === 0) continue
      ledger.post({ month, from: 'employer', to: account, cents, kind: 'match', sourceId: id })
      matchCents += cents
    }

    let shortfallCents = 0

    let loanPaymentCents = 0
    let chargedCents = 0
    for (const [index, loan] of plan.loans.entries()) {
      const pool = accountCount + index
      const owed = 0 - ledger.balances[pool]!
      if (owed === 0) continue
      const interest = interestCents(owed, loan.annualRate)
      if (!Number.isSafeInteger(interest)) return TOO_LARGE
      if (interest > 0) {
        ledger.post({ month, from: pool, to: 'interest', cents: interest, kind: 'interest', sourceId: loan.id })
      }
      const due = Math.min(loan.paymentCents, owed + interest)
      const unpaid = pay(month, due, pool, 'loanPayment', loan.id)
      // What is not paid stays owed. Nothing new is borrowed.
      if (unpaid > 0) shortfalls.push({ month, kind: 'loan', sourceId: loan.id, cents: unpaid })
      chargedCents += interest
      loanPaymentCents += due
      shortfallCents += unpaid
    }

    let spendingCents = 0
    for (const item of compiled.expenses) {
      const due = amountDue(item, month)
      if (!Number.isSafeInteger(due)) return TOO_LARGE
      spendingCents += due
      const unpaid = pay(month, due, 'expense', 'expense', item.id)
      // Not borrowed and not carried forward.
      if (unpaid > 0) shortfalls.push({ month, kind: 'expense', sourceId: item.id, cents: unpaid })
      shortfallCents += unpaid
    }

    // What is not paid was not taken, so it stays part of what is left.
    const paidCents = loanPaymentCents + spendingCents - shortfallCents
    const remainingCents = Math.max(0, incomeCents - paycheckSavedCents - paidCents)
    // This account already holds the month's income, so with cash at the amount to keep all of what remains is free.
    const keepCents = growCents(plan.cashToKeep.value, inflation, k)
    const overKeepCents = ledger.balances[compiled.incomeAccount]! - keepCents
    const freeCents = Math.max(0, Math.min(remainingCents, overKeepCents))
    const fromLeftover = leftoverPostings(compiled.leftoverSavings, month, incomePosted, freeCents)
    if (fromLeftover === null) return TOO_LARGE
    let leftoverSavedCents = 0
    for (const { id, account, cents } of fromLeftover) {
      if (cents === 0) continue
      ledger.post({ month, from: compiled.incomeAccount, to: account, cents, kind: 'contribution', sourceId: id })
      leftoverSavedCents += cents
    }
    const restCents = freeCents - leftoverSavedCents
    let placedCents = 0
    if (compiled.restAccount !== null && restCents > 0) {
      const [from, to] = [compiled.incomeAccount, compiled.restAccount]
      ledger.post({ month, from, to, cents: restCents, kind: 'leftover', sourceId: null })
      placedCents = restCents
    }

    let growthCents = 0
    let feeCents = 0
    for (let account = 0; account < accountCount; account++) {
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

    let valueChangeCents = 0
    for (const [index, rate] of compiled.monthlyValueRates.entries()) {
      const pool = propertyStart + index
      const change = roundCents(ledger.balances[pool]! * rate)
      if (!Number.isSafeInteger(change)) return TOO_LARGE
      if (change > 0) {
        ledger.post({ month, from: 'market', to: pool, cents: change, kind: 'valueChange', sourceId: null })
      } else if (change < 0) {
        ledger.post({ month, from: pool, to: 'market', cents: -change, kind: 'valueChange', sourceId: null })
      }
      valueChangeCents += change
    }

    const closingCents = ledger.balances.slice(0, accountCount)
    const owedCents = ledger.balances.slice(accountCount, propertyStart).map((balance) => 0 - balance)
    const propertyCents = ledger.balances.slice(propertyStart)
    // Checked apart, because a sum that passed the exact numbers could come back within them when debts are taken off.
    const assetCents = sum(closingCents) + sum(propertyCents)
    const debtCents = sum(owedCents)
    movedCents += incomeCents + loanPaymentCents + spendingCents + chargedCents
    movedCents += Math.abs(growthCents) + feeCents + Math.abs(valueChangeCents)
    movedCents += paycheckSavedCents + matchCents + leftoverSavedCents + placedCents
    if (![assetCents, debtCents, movedCents, ...ledger.balances].every(Number.isSafeInteger)) return TOO_LARGE

    months.push({
      month,
      incomeCents,
      matchCents,
      loanPaymentCents,
      spendingCents,
      savedCents: paycheckSavedCents + leftoverSavedCents,
      paycheckSavedCents,
      refillCents: remainingCents - freeCents,
      restCents,
      shortfallCents,
      interestCents: chargedCents,
      valueChangeCents,
      growthCents,
      feeCents,
      closingCents,
      owedCents,
      propertyCents,
      netWorthCents: assetCents - debtCents,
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
      loans: plan.loans.map(({ id, kind, name }) => ({ id, kind, name })),
      properties: plan.properties.map(({ id, kind, name }) => ({ id, kind, name })),
      months,
      entries: ledger.entries,
      shortfalls,
      firstShortfallMonth: shortfalls[0]?.month ?? null,
    },
  }
}
