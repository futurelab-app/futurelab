import { toMonthIndex, toMonthKey } from '@/domain/months'
import {
  createStarterPlan,
  planSchema,
  type Account,
  type Expense,
  type Income,
  type PlanDoc,
  type StarterAnswers,
} from '@/domain/plan'
import { simulatePlan, type MonthlyReturn, type Projection } from '@/engines/projection/simulate'

// Small fictional plans for the worked examples. Every amount helper takes whole dollars unless it says cents.

export const START = '2027-01'
export const ME = 'me'

export const account = (
  id: string,
  type: Account['type'],
  dollars: number,
  change: Partial<Account> = {},
): Account => ({
  id,
  ownerId: ME,
  type,
  name: id,
  openingCents: dollars * 100,
  annualReturn: null,
  annualFee: null,
  ...change,
})

export const monthlyExpense = (dollars: number): Expense => ({
  id: 'spending',
  name: 'Spending',
  category: 'Other',
  amountCents: dollars * 100,
  frequency: 'monthly',
  growth: { kind: 'none' },
  start: { at: 'planStart' },
  end: { at: 'planEnd' },
})

export const yearlySalary = (dollars: number): Income => ({
  id: 'salary',
  ownerId: ME,
  name: 'Salary',
  kind: 'salary',
  amountCents: dollars * 100,
  frequency: 'yearly',
  growth: { kind: 'none' },
  start: { at: 'planStart' },
  end: { at: 'retirement', memberId: ME },
})

export const entered = <T>(value: T) => ({ value, source: 'entered' as const })

export const member = (birthMonth: string, retirementAge = 65, endAge = 95) => ({
  id: ME,
  birthMonth,
  retirementAge,
  endAge: entered(endAge),
})

/** A plan with every rate at zero. The default member reaches 95 after `months` months. */
export function plan(months: number, change: Partial<PlanDoc> = {}): PlanDoc {
  return planSchema.parse({
    schemaVersion: 1,
    id: 'plan',
    revision: 1,
    startMonth: START,
    members: [member(toMonthKey(toMonthIndex(START) + months - 95 * 12))],
    accounts: [account('cash', 'cash', 0)],
    incomes: [],
    expenses: [],
    assumptions: {
      investmentReturn: entered(0),
      cashReturn: entered(0),
      inflation: entered(0),
      salaryGrowth: entered({ follow: 'inflation' }),
      expenseGrowth: entered({ follow: 'inflation' }),
      investmentFee: entered(0),
    },
    ...change,
  })
}

export function project(input: PlanDoc, monthlyReturn?: MonthlyReturn): Projection {
  const outcome = simulatePlan(input, { monthlyReturn })
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.projection
}

export const starter = (answers: Partial<StarterAnswers>) => {
  let next = 0
  return createStarterPlan(
    {
      birthMonth: '1960-01',
      retirementAge: 67,
      cashCents: 0,
      investmentCents: 0,
      yearlyIncomeCents: 0,
      yearlySpendingCents: 0,
      ...answers,
    },
    START,
    () => `id-${next++}`,
  )
}

export const expense = (change: Partial<Expense> = {}): Expense => ({ ...monthlyExpense(1_000), ...change })

// Runs to the end of the plan, because the member of a short plan is already past retirement.
export const income = (change: Partial<Income> = {}): Income => ({
  ...yearlySalary(1_000),
  end: { at: 'planEnd' },
  ...change,
})

export const investment = (dollars: number, change: Partial<Account> = {}) => [
  account('cash', 'cash', 0),
  account('a', 'investment', dollars, change),
]

export const rates = (change: Partial<Record<keyof PlanDoc['assumptions'], number>>): PlanDoc['assumptions'] => {
  const zero = plan(1).assumptions
  return {
    ...zero,
    ...Object.fromEntries(Object.entries(change).map(([key, value]) => [key, entered(value)])),
  }
}

// 1% a month, stated as the yearly rate that twelve such months make.
export const ONE_PERCENT_A_MONTH = 1.01 ** 12 - 1

export const from = (month: string) => ({ at: 'month' as const, month })

export const incomeCents = (input: PlanDoc) => project(input).months.map((m) => m.incomeCents)
