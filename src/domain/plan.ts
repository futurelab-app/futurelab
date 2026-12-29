import { ageAt, toMonthIndex, type MonthKey } from './months'
import { z } from './zod'

export const PLAN_SCHEMA_VERSION = 1
export const NAME_LIMIT = 60
export const DEFAULT_END_AGE = 95
export const MAX_END_AGE = 120
export const MIN_RETIREMENT_AGE = 16
export const MAX_RETIREMENT_AGE = 100
/** How old the person can be in the month a plan starts. */
export const MIN_START_AGE = 16
export const MAX_START_AGE = 100
export const MAX_CENTS = 100_000_000_000_000
export const RETURN_LIMITS = { min: -0.5, max: 0.5 }
export const GROWTH_LIMITS = { min: -0.1, max: 0.3 }
export const FEE_LIMITS = { min: 0, max: 0.1 }

/** The end age a plan starts with. Someone already that old still needs a plan that covers at least a year. */
export const defaultEndAge = (age: number) => Math.max(DEFAULT_END_AGE, age + 1)

export const isStartingAge = (age: number) => age >= MIN_START_AGE && age <= MAX_START_AGE

/** The birth years that can give such an age. The earliest of them does so only for the later birth months. */
export function birthYearLimits(startMonth: number) {
  const startYear = Math.floor(startMonth / 12)
  return { min: startYear - MAX_START_AGE - 1, max: startYear - MIN_START_AGE }
}

export const ageAtStart = (plan: { startMonth: string; members: { birthMonth: string }[] }) =>
  ageAt(toMonthIndex(plan.members[0]!.birthMonth), toMonthIndex(plan.startMonth))

export const EXPENSE_CATEGORIES = [
  'Housing',
  'Utilities',
  'Food',
  'Transportation',
  'Insurance',
  'Healthcare',
  'Travel',
  'Entertainment',
  'Shopping',
  'Education',
  'Childcare',
  'Family support',
  'Charitable giving',
  'Other',
] as const

const id = z.string().min(1)
const name = z.string().min(1).max(NAME_LIMIT)
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const cents = z.int().min(0).max(MAX_CENTS)
const rate = (limits: { min: number; max: number }) => z.number().min(limits.min).max(limits.max)
const returnRate = rate(RETURN_LIMITS)
const growthRate = rate(GROWTH_LIMITS)
const feeRate = rate(FEE_LIMITS)

const sourced = <T extends z.ZodType>(value: T) => z.strictObject({ value, source: z.enum(['default', 'entered']) })

const dateRef = z.discriminatedUnion('at', [
  z.strictObject({ at: z.literal('planStart') }),
  z.strictObject({ at: z.literal('planEnd') }),
  z.strictObject({ at: z.literal('month'), month }),
  z.strictObject({ at: z.literal('age'), memberId: id, age: z.int().min(0).max(MAX_END_AGE) }),
  z.strictObject({ at: z.literal('retirement'), memberId: id }),
])

const planGrowth = z.discriminatedUnion('follow', [
  z.strictObject({ follow: z.literal('inflation') }),
  z.strictObject({ follow: z.literal('none'), rate: growthRate }),
])

const frequency = z.enum(['monthly', 'yearly', 'weekly', 'biweekly', 'once'])

const incomeGrowth = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['planSalaryGrowth', 'inflation', 'none']) }),
  z.strictObject({ kind: z.literal('custom'), rate: growthRate }),
])

const expenseGrowth = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['planExpenseGrowth', 'none']) }),
  z.strictObject({ kind: z.literal('custom'), rate: growthRate }),
])

const member = z.strictObject({
  id,
  birthMonth: month,
  retirementAge: z.int().min(MIN_RETIREMENT_AGE).max(MAX_RETIREMENT_AGE),
  endAge: sourced(z.int().min(1).max(MAX_END_AGE)),
})

const account = z.strictObject({
  id,
  ownerId: id,
  type: z.enum(['cash', 'investment']),
  name,
  openingCents: cents,
  annualReturn: returnRate.nullable(),
  annualFee: feeRate.nullable(),
})

const income = z.strictObject({
  id,
  ownerId: id,
  name,
  kind: z.enum(['salary', 'other']),
  amountCents: cents,
  frequency,
  growth: incomeGrowth,
  start: dateRef,
  end: dateRef,
})

const expense = z.strictObject({
  id,
  name,
  category: z.enum(EXPENSE_CATEGORIES),
  amountCents: cents,
  frequency,
  growth: expenseGrowth,
  start: dateRef,
  end: dateRef,
})

const assumptions = z.strictObject({
  investmentReturn: sourced(returnRate),
  cashReturn: sourced(returnRate),
  inflation: sourced(growthRate),
  salaryGrowth: sourced(planGrowth),
  expenseGrowth: sourced(planGrowth),
  investmentFee: sourced(feeRate),
})

const uniqueIds = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length

export const planSchema = z
  .strictObject({
    schemaVersion: z.literal(PLAN_SCHEMA_VERSION),
    id,
    revision: z.int().min(1),
    startMonth: month,
    members: z.array(member).length(1),
    accounts: z
      .array(account)
      .refine(uniqueIds, 'Account ids must be unique.')
      .refine((items) => items.some((item) => item.type === 'cash'), 'A plan needs a cash account.'),
    incomes: z.array(income).refine(uniqueIds, 'Income ids must be unique.'),
    expenses: z.array(expense).refine(uniqueIds, 'Expense ids must be unique.'),
    assumptions,
  })
  .superRefine((plan, context) => {
    const invalid = (message: string, path: (string | number)[]) => context.addIssue({ code: 'custom', message, path })
    const members = new Set(plan.members.map((item) => item.id))

    plan.members.forEach((item, index) => {
      const born = toMonthIndex(item.birthMonth)
      const start = toMonthIndex(plan.startMonth)
      if (born > start) invalid('Birth month is after the plan starts.', ['members', index, 'birthMonth'])
      if (item.endAge.value <= ageAt(born, start)) {
        invalid('The end age must be above the current age.', ['members', index, 'endAge'])
      }
    })
    plan.accounts.forEach((item, index) => {
      if (!members.has(item.ownerId)) invalid('Unknown owner.', ['accounts', index, 'ownerId'])
    })
    plan.incomes.forEach((item, index) => {
      if (!members.has(item.ownerId)) invalid('Unknown owner.', ['incomes', index, 'ownerId'])
    })
    for (const list of ['incomes', 'expenses'] as const) {
      plan[list].forEach((item, index) => {
        for (const edge of ['start', 'end'] as const) {
          const ref = item[edge]
          if ('memberId' in ref && !members.has(ref.memberId)) invalid('Unknown member.', [list, index, edge])
        }
      })
    }
  })

export type PlanDoc = z.infer<typeof planSchema>
export type Account = PlanDoc['accounts'][number]
export type Income = PlanDoc['incomes'][number]
export type Expense = PlanDoc['expenses'][number]
export type ExpenseCategory = Expense['category']
export type DateRef = Income['start']
export type Sourced<T> = { value: T; source: 'default' | 'entered' }
export type PlanGrowth = PlanDoc['assumptions']['salaryGrowth']['value']
export type IncomeGrowth = Income['growth']
export type ExpenseGrowth = Expense['growth']
export type Frequency = Income['frequency']

const byDefault = <T>(value: T): Sourced<T> => ({ value, source: 'default' })

export const DEFAULT_ASSUMPTIONS: PlanDoc['assumptions'] = {
  investmentReturn: byDefault(0.06),
  cashReturn: byDefault(0),
  inflation: byDefault(0.025),
  salaryGrowth: byDefault({ follow: 'inflation' }),
  expenseGrowth: byDefault({ follow: 'inflation' }),
  investmentFee: byDefault(0),
}

export type StarterAnswers = {
  birthMonth: MonthKey
  retirementAge: number
  cashCents: number
  investmentCents: number
  yearlyIncomeCents: number
  yearlySpendingCents: number
}

export function createStarterPlan(answers: StarterAnswers, startMonth: MonthKey, newId: () => string): PlanDoc {
  const memberId = newId()
  const age = ageAt(toMonthIndex(answers.birthMonth), toMonthIndex(startMonth))
  const account = (type: Account['type'], accountName: string, openingCents: number): Account => ({
    id: newId(),
    ownerId: memberId,
    type,
    name: accountName,
    openingCents,
    annualReturn: null,
    annualFee: null,
  })

  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    id: newId(),
    revision: 1,
    startMonth,
    members: [
      {
        id: memberId,
        birthMonth: answers.birthMonth,
        retirementAge: answers.retirementAge,
        endAge: byDefault(defaultEndAge(age)),
      },
    ],
    accounts: [
      account('cash', 'Cash', answers.cashCents),
      account('investment', 'Investments', answers.investmentCents),
    ],
    incomes:
      answers.yearlyIncomeCents === 0
        ? []
        : [
            {
              id: newId(),
              ownerId: memberId,
              name: 'Salary',
              kind: 'salary',
              amountCents: answers.yearlyIncomeCents,
              frequency: 'yearly',
              growth: { kind: 'planSalaryGrowth' },
              start: { at: 'planStart' },
              end: { at: 'retirement', memberId },
            },
          ],
    expenses:
      answers.yearlySpendingCents === 0
        ? []
        : [
            {
              id: newId(),
              name: 'Living expenses',
              category: 'Other',
              amountCents: answers.yearlySpendingCents,
              frequency: 'yearly',
              growth: { kind: 'planExpenseGrowth' },
              start: { at: 'planStart' },
              end: { at: 'planEnd' },
            },
          ],
    // Parsing returns new objects, so editing one plan cannot change the defaults.
    assumptions: assumptions.parse(DEFAULT_ASSUMPTIONS),
  }
}

export function openingBalanceCents(account: Account): number {
  return account.openingCents
}
