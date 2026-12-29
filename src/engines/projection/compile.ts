import { splitAnnualCents } from '@/domain/money'
import { toMonthIndex } from '@/domain/months'
import type { DateRef, Expense, Income, PlanDoc } from '@/domain/plan'
import { monthlyFeeRate, monthlyRate } from './rates'

export type MonthlyReturn = (accountIndex: number, monthIndex: number) => number

/** An income or expense with every date and rate resolved. */
export type CompiledItem = {
  id: string
  /** Posts in the months from start up to, not including, end. */
  start: number
  end: number
  /** The amount before growth in each calendar month, January first. */
  amounts: number[]
  growthRate: number
  /** The month the amount is entered for, from which its growth is counted. */
  baseMonth: number
}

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
  /** The order spending draws accounts in: cash first, then investments, each in creation order. */
  drawOrder: number[]
  monthlyReturn: MonthlyReturn
  monthlyFeeRates: number[]
}

const PER_YEAR = { monthly: 12, yearly: 1, weekly: 52, biweekly: 26 } as const

type Member = PlanDoc['members'][number]

const monthAtAge = (member: Member, age: number) => toMonthIndex(member.birthMonth) + age * 12

const memberOf = (plan: PlanDoc, id: string) => plan.members.find((member) => member.id === id)!

export function resolveDateRef(ref: DateRef, plan: PlanDoc): number {
  switch (ref.at) {
    case 'planStart':
      return toMonthIndex(plan.startMonth)
    case 'planEnd':
      return monthAtAge(plan.members[0]!, plan.members[0]!.endAge.value)
    case 'month':
      return toMonthIndex(ref.month)
    case 'age':
      return monthAtAge(memberOf(plan, ref.memberId), ref.age)
    case 'retirement': {
      const member = memberOf(plan, ref.memberId)
      return monthAtAge(member, member.retirementAge)
    }
  }
}

function planGrowthRate(plan: PlanDoc, key: 'salaryGrowth' | 'expenseGrowth'): number {
  const chosen = plan.assumptions[key].value
  return chosen.follow === 'inflation' ? plan.assumptions.inflation.value : chosen.rate
}

function compileItem(plan: PlanDoc, item: Income | Expense): CompiledItem {
  const { id, amountCents, frequency, growth } = item
  const start = resolveDateRef(item.start, plan)
  // Amounts that follow something are entered in plan-start dollars, even when they begin later.
  const following = (growthRate: number) => ({ growthRate, baseMonth: toMonthIndex(plan.startMonth) })
  const fromOwnStart = (growthRate: number) => ({ growthRate, baseMonth: start })

  const grown = () => {
    switch (growth.kind) {
      case 'planSalaryGrowth':
        return following(planGrowthRate(plan, 'salaryGrowth'))
      case 'planExpenseGrowth':
        return following(planGrowthRate(plan, 'expenseGrowth'))
      case 'inflation':
        return following(plan.assumptions.inflation.value)
      case 'custom':
        return fromOwnStart(growth.rate)
      case 'none':
        return fromOwnStart(0)
    }
  }

  if (frequency === 'once') {
    // A one-time amount has a date and no end.
    return { id, start, end: start + 1, amounts: Array<number>(12).fill(amountCents), ...grown() }
  }

  const annualCents = amountCents * PER_YEAR[frequency]
  return {
    id,
    start,
    end: resolveDateRef(item.end, plan),
    amounts: Array.from({ length: 12 }, (_, index) => splitAnnualCents(annualCents, index + 1)),
    ...grown(),
  }
}

export function compilePlan(plan: PlanDoc): CompiledPlan {
  const member = plan.members[0]!
  const { assumptions } = plan
  const indexes = plan.accounts.map((_, index) => index)
  const drawOrder = [
    ...indexes.filter((index) => plan.accounts[index]!.type === 'cash'),
    ...indexes.filter((index) => plan.accounts[index]!.type === 'investment'),
  ]

  const returns = plan.accounts.map((account) => {
    const planReturn = account.type === 'cash' ? assumptions.cashReturn : assumptions.investmentReturn
    return monthlyRate(account.annualReturn ?? planReturn.value)
  })

  return {
    startMonth: toMonthIndex(plan.startMonth),
    endMonth: monthAtAge(member, member.endAge.value),
    birthMonth: toMonthIndex(member.birthMonth),
    retirementMonth: monthAtAge(member, member.retirementAge),
    incomes: plan.incomes.map((item) => compileItem(plan, item)),
    expenses: plan.expenses.map((item) => compileItem(plan, item)),
    incomeAccount: drawOrder[0]!,
    drawOrder,
    monthlyReturn: (accountIndex) => returns[accountIndex]!,
    monthlyFeeRates: plan.accounts.map((account) =>
      // The plan's fee is for investments. A cash account pays one only if it has its own.
      monthlyFeeRate(account.annualFee ?? (account.type === 'investment' ? assumptions.investmentFee.value : 0)),
    ),
  }
}
