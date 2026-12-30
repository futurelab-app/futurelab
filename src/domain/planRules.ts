import { toMonthIndex } from './months'
import type { Contribution, DateRef, Expense, Income, PlanDoc } from './plan'

/** How the dates and growth rates of a plan are read. The projection and a restart both go by these. */

type Member = PlanDoc['members'][number]
type ContributionGrowth = Extract<Contribution['amount'], { kind: 'amount' }>['growth']

export const monthAtAge = (member: Member, age: number) => toMonthIndex(member.birthMonth) + age * 12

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

/**
 * The yearly rate of an income or expense. An amount that follows something is entered in plan-start dollars, even when
 * it begins later. Any other is entered as it is in the month it starts.
 */
export function itemGrowth(plan: PlanDoc, { growth }: Income | Expense): { rate: number; followsPlan: boolean } {
  switch (growth.kind) {
    case 'planSalaryGrowth':
      return { rate: planGrowthRate(plan, 'salaryGrowth'), followsPlan: true }
    case 'planExpenseGrowth':
      return { rate: planGrowthRate(plan, 'expenseGrowth'), followsPlan: true }
    case 'inflation':
      return { rate: plan.assumptions.inflation.value, followsPlan: true }
    case 'custom':
      return { rate: growth.rate, followsPlan: false }
    case 'none':
      return { rate: 0, followsPlan: false }
  }
}

/** The yearly rate of a set saving, which is always entered in plan-start dollars. */
export function savingRate(plan: PlanDoc, growth: ContributionGrowth): number {
  switch (growth.kind) {
    case 'inflation':
      return plan.assumptions.inflation.value
    case 'custom':
      return growth.rate
    case 'none':
      return 0
  }
}

/** Whether an income arrives whole in one month, of every year or only once. */
export const paidAtOnce = ({ frequency, payMonth }: Income) => frequency === 'once' || payMonth !== null
