import { ACCOUNT_TYPE_IDS, isCash, type AccountTypeId } from './accountTypes'
import { ageAt, toMonthIndex, type MonthKey } from './months'
import { z } from './zod'

export const PLAN_SCHEMA_VERSION = 2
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
export const SHARE_LIMITS = { min: 0, max: 1 }
export const MATCH_RATE_LIMITS = { min: 0, max: 2 }
export const LOAN_RATE_LIMITS = { min: 0, max: 0.5 }
export const VALUE_CHANGE_LIMITS = { min: -0.5, max: 0.5 }
export const LIST_LIMITS = { accounts: 100, incomes: 100, expenses: 300, loans: 50, properties: 50 }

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
/** From 1900 to 2199, which covers every date a form takes. Growth over thousands of years would take minutes. */
const month = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/)
const cents = z.int().min(0).max(MAX_CENTS)
const rate = (limits: { min: number; max: number }) => z.number().min(limits.min).max(limits.max)
const returnRate = rate(RETURN_LIMITS)
const growthRate = rate(GROWTH_LIMITS)
const feeRate = rate(FEE_LIMITS)
const share = rate(SHARE_LIMITS)
/** The month a balance or value was typed in. */
const balanceMonth = month.nullable()
/** The calendar month a yearly amount is paid in. */
const payMonth = z.int().min(1).max(12).nullable()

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

const contributionGrowth = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['inflation', 'none']) }),
  z.strictObject({ kind: z.literal('custom'), rate: growthRate }),
])

const contributionAmount = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('percent'), share }),
  z.strictObject({
    kind: z.literal('amount'),
    cents,
    frequency: frequency.exclude(['once']),
    growth: contributionGrowth,
  }),
])

const valueChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['inflation', 'none']) }),
  z.strictObject({ kind: z.literal('custom'), rate: rate(VALUE_CHANGE_LIMITS) }),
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
  type: z.enum(ACCOUNT_TYPE_IDS),
  name,
  openingCents: cents,
  annualReturn: returnRate.nullable(),
  annualFee: feeRate.nullable(),
  balanceMonth,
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
  payMonth,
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
  payMonth,
})

const contribution = z.strictObject({
  id,
  accountId: id,
  from: z.enum(['paycheck', 'leftover']),
  /** The income it stops with. It may name an income that was deleted, and is then not counted. */
  incomeId: id.nullable(),
  amount: contributionAmount,
  match: z.strictObject({ rate: rate(MATCH_RATE_LIMITS), upToShare: share.nullable() }).nullable(),
})

const leftover = z
  .discriminatedUnion('to', [
    z.strictObject({ to: z.literal('cash') }),
    z.strictObject({ to: z.literal('account'), accountId: id }),
  ])
  .nullable()

const loan = z.strictObject({
  id,
  ownerId: id,
  kind: z.enum(['mortgage', 'auto', 'student', 'personal', 'creditCard', 'medical', 'other']),
  name,
  balanceCents: cents,
  annualRate: rate(LOAN_RATE_LIMITS),
  paymentCents: cents,
  balanceMonth,
})

const property = z.strictObject({
  id,
  ownerId: id,
  kind: z.enum(['home', 'otherRealEstate', 'vehicle', 'other']),
  name,
  valueCents: cents,
  change: valueChange,
  balanceMonth,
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
    /** When the plan was last written. */
    changedAt: z.iso.datetime().nullable(),
    startMonth: month,
    members: z.array(member).length(1),
    accounts: z
      .array(account)
      .max(LIST_LIMITS.accounts)
      .refine(uniqueIds, 'Account ids must be unique.')
      .refine((items) => items.some(isCash), 'A plan needs a cash account.'),
    incomes: z.array(income).max(LIST_LIMITS.incomes).refine(uniqueIds, 'Income ids must be unique.'),
    expenses: z.array(expense).max(LIST_LIMITS.expenses).refine(uniqueIds, 'Expense ids must be unique.'),
    /** The amount of cash that leftover money refills first. */
    cashToKeep: sourced(cents),
    /** In the order leftover money goes to them. */
    contributions: z
      .array(contribution)
      .max(LIST_LIMITS.accounts)
      .refine(uniqueIds, 'Contribution ids must be unique.')
      .refine(
        (items) => new Set(items.map((item) => item.accountId)).size === items.length,
        'An account has one contribution at most.',
      ),
    /** Where money that is still left goes, or null while that was not chosen. */
    leftover,
    loans: z.array(loan).max(LIST_LIMITS.loans).refine(uniqueIds, 'Loan ids must be unique.'),
    properties: z.array(property).max(LIST_LIMITS.properties).refine(uniqueIds, 'Property ids must be unique.'),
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
    for (const list of ['accounts', 'incomes', 'loans', 'properties'] as const) {
      plan[list].forEach((item, index) => {
        if (!members.has(item.ownerId)) invalid('Unknown owner.', [list, index, 'ownerId'])
      })
    }
    const accounts = new Set(plan.accounts.map((item) => item.id))
    plan.contributions.forEach((item, index) => {
      const at = (field: string) => ['contributions', index, field]
      if (!accounts.has(item.accountId)) invalid('Unknown account.', at('accountId'))
      if (item.incomeId === null && !(item.from === 'leftover' && item.amount.kind === 'amount')) {
        invalid('This saving needs an income.', at('incomeId'))
      }
      if (item.match && item.from !== 'paycheck') invalid('Only a saving from pay is matched.', at('match'))
    })
    if (plan.leftover?.to === 'account' && !accounts.has(plan.leftover.accountId)) {
      invalid('Unknown account.', ['leftover', 'accountId'])
    }
    for (const list of ['incomes', 'expenses'] as const) {
      plan[list].forEach((item, index) => {
        for (const edge of ['start', 'end'] as const) {
          const ref = item[edge]
          if ('memberId' in ref && !members.has(ref.memberId)) invalid('Unknown member.', [list, index, edge])
        }
        if (item.payMonth !== null && item.frequency !== 'yearly') {
          invalid('Only a yearly amount is paid in one month.', [list, index, 'payMonth'])
        }
      })
    }
  })

export type PlanDoc = z.infer<typeof planSchema>
export type Account = PlanDoc['accounts'][number]
export type Income = PlanDoc['incomes'][number]
export type Expense = PlanDoc['expenses'][number]
export type Contribution = PlanDoc['contributions'][number]
export type Match = NonNullable<Contribution['match']>
export type LeftoverChoice = NonNullable<PlanDoc['leftover']>
export type Loan = PlanDoc['loans'][number]
export type Property = PlanDoc['properties'][number]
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
  const account = (type: AccountTypeId, accountName: string, openingCents: number): Account => ({
    id: newId(),
    ownerId: memberId,
    type,
    name: accountName,
    openingCents,
    annualReturn: null,
    annualFee: null,
    balanceMonth: startMonth,
  })

  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    id: newId(),
    revision: 1,
    changedAt: null,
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
              payMonth: null,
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
              payMonth: null,
            },
          ],
    cashToKeep: byDefault(answers.cashCents),
    contributions: [],
    leftover: null,
    loans: [],
    properties: [],
    // Parsing returns new objects, so editing one plan cannot change the defaults.
    assumptions: assumptions.parse(DEFAULT_ASSUMPTIONS),
  }
}

export function openingBalanceCents(account: Account): number {
  return account.openingCents
}
