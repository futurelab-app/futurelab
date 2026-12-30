import { accountType, isCash } from '@/domain/accountTypes'
import { splitAnnualCents } from '@/domain/money'
import { toMonthIndex } from '@/domain/months'
import type { Contribution, Expense, Income, PlanDoc } from '@/domain/plan'
import { itemGrowth, monthAtAge, paidAtOnce, resolveDateRef, savingRate } from '@/domain/planRules'
import { monthlyFeeRate, monthlyRate, type CompiledItem } from './rates'
import {
  compileMatches,
  type CompiledMatch,
  type CompiledSaving,
  type PaycheckSaving,
  type SavingAmount,
} from './savings'

export type MonthlyReturn = (accountIndex: number, monthIndex: number) => number

export type CompiledPlan = {
  startMonth: number
  /** The first month after the plan. */
  endMonth: number
  birthMonth: number
  retirementMonth: number
  /** In the order of the plan. */
  incomes: CompiledItem[]
  expenses: CompiledItem[]
  /** The account income is paid into. */
  incomeAccount: number
  /** Savings from pay in the stored order, without those that cannot post. */
  paycheckSavings: PaycheckSaving[]
  matches: CompiledMatch[]
  /** Savings from what is left, in the order they are filled. */
  leftoverSavings: CompiledSaving[]
  /** Where money still left goes, or null when it stays in the account that receives income. */
  restAccount: number | null
  /** The order spending draws accounts in: cash first, then the others it may use, each in creation order. */
  drawOrder: number[]
  monthlyReturn: MonthlyReturn
  monthlyFeeRates: number[]
  /** In the order of the plan. */
  monthlyValueRates: number[]
}

const PER_YEAR = { monthly: 12, yearly: 1, weekly: 52, biweekly: 26 } as const

export { resolveDateRef }

/** A yearly amount as the share of each calendar month, January first. */
const spread = (annualCents: number) =>
  Array.from({ length: 12 }, (_, index) => splitAnnualCents(annualCents, index + 1))

function compileItem(plan: PlanDoc, item: Income | Expense): CompiledItem {
  const { id, amountCents, frequency } = item
  const start = resolveDateRef(item.start, plan)
  const { rate, followsPlan } = itemGrowth(plan, item)
  const grown = { growthRate: rate, baseMonth: followsPlan ? toMonthIndex(plan.startMonth) : start }

  if (frequency === 'once') {
    // A one-time amount has a date and no end.
    return { id, start, end: start + 1, amounts: Array<number>(12).fill(amountCents), ...grown }
  }

  const annualCents = amountCents * PER_YEAR[frequency]
  const { payMonth } = item
  const amounts =
    payMonth === null
      ? spread(annualCents)
      : Array.from({ length: 12 }, (_, index) => (index + 1 === payMonth ? annualCents : 0))
  return { id, start, end: resolveDateRef(item.end, plan), amounts, ...grown }
}

/**
 * A saving has no start of its own: a set amount is entered in plan-start dollars and runs up to `end`. From pay that
 * arrives at once, a year of it is due in every month, and the months without pay post none of it.
 */
function compileSavingAmount(plan: PlanDoc, { id, amount }: Contribution, end: number, atOnce: boolean): SavingAmount {
  if (amount.kind === 'percent') return amount
  const { cents, frequency, growth } = amount
  const start = toMonthIndex(plan.startMonth)
  const growthRate = savingRate(plan, growth)
  const annualCents = cents * PER_YEAR[frequency]
  const amounts = atOnce ? Array<number>(12).fill(annualCents) : spread(annualCents)
  return { kind: 'amount', schedule: { id, start, end, amounts, growthRate, baseMonth: start } }
}

function compileSavings(plan: PlanDoc, incomes: CompiledItem[], incomeAccount: number, endMonth: number) {
  const paycheck: PaycheckSaving[] = []
  const leftover: CompiledSaving[] = []
  for (const item of plan.contributions) {
    const account = plan.accounts.findIndex(({ id }) => id === item.accountId)
    const position = plan.incomes.findIndex(({ id }) => id === item.incomeId)
    const income = position === -1 ? null : position
    // Saving into the account that receives the pay moves nothing, and a deleted income leaves nothing to save.
    if (account === incomeAccount || (item.incomeId !== null && income === null)) continue
    const end = income === null ? endMonth : incomes[income]!.end
    const atOnce = item.from === 'paycheck' && paidAtOnce(plan.incomes[position]!)
    const amount = compileSavingAmount(plan, item, end, atOnce)
    const saving = { id: item.id, account, income, amount }
    if (item.from === 'leftover') leftover.push(saving)
    // A saving from pay always names an income.
    else paycheck.push({ ...saving, income: income!, match: item.match })
  }
  return { paycheckSavings: paycheck, matches: compileMatches(plan.accounts, paycheck), leftoverSavings: leftover }
}

export function compilePlan(plan: PlanDoc): CompiledPlan {
  const member = plan.members[0]!
  const { assumptions } = plan
  const indexes = plan.accounts.map((_, index) => index)
  const cash = plan.accounts.map(isCash)
  const drawOrder = [
    ...indexes.filter((index) => cash[index]),
    ...indexes.filter((index) => !cash[index] && accountType(plan.accounts[index]!.type).spendable),
  ]

  const returns = plan.accounts.map((account) => {
    const planReturn = isCash(account) ? assumptions.cashReturn : assumptions.investmentReturn
    return monthlyRate(account.annualReturn ?? planReturn.value)
  })

  const incomes = plan.incomes.map((item) => compileItem(plan, item))
  const incomeAccount = drawOrder[0]!
  const endMonth = monthAtAge(member, member.endAge.value)
  const chosen = plan.leftover
  const restAccount = chosen?.to === 'account' ? plan.accounts.findIndex(({ id }) => id === chosen.accountId) : null

  return {
    startMonth: toMonthIndex(plan.startMonth),
    endMonth,
    birthMonth: toMonthIndex(member.birthMonth),
    retirementMonth: monthAtAge(member, member.retirementAge),
    incomes,
    expenses: plan.expenses.map((item) => compileItem(plan, item)),
    incomeAccount,
    ...compileSavings(plan, incomes, incomeAccount, endMonth),
    restAccount: restAccount === incomeAccount ? null : restAccount,
    drawOrder,
    monthlyReturn: (accountIndex) => returns[accountIndex]!,
    monthlyFeeRates: plan.accounts.map((account) =>
      // The plan's fee is for investments. A cash account pays one only if it has its own.
      monthlyFeeRate(account.annualFee ?? (isCash(account) ? 0 : assumptions.investmentFee.value)),
    ),
    monthlyValueRates: plan.properties.map(({ change }) => {
      if (change.kind === 'custom') return monthlyRate(change.rate)
      return change.kind === 'inflation' ? monthlyRate(assumptions.inflation.value) : 0
    }),
  }
}
