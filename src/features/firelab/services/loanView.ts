import { LOAN_KINDS, lowerExpense } from '@/domain/debtAndProperty'
import { coversInterest, payoff } from '@/domain/loans'
import { interestCents } from '@/domain/money'
import { toMonthIndex } from '@/domain/months'
import type { Expense, Loan, PlanDoc } from '@/domain/plan'
import { resolveDateRef } from '@/engines/projection/compile'
import { formatAmount, formatMoney, formatMonth, formatRate } from '@/shared/format'
import { HOW_OFTEN } from './cashFlowView'

type Terms = Pick<Loan, 'balanceCents' | 'annualRate' | 'paymentCents'>

/** When the loan ends if every payment is made from the start of the plan, as far as the plan reaches. */
function outlook(plan: PlanDoc, terms: Terms): { text: string; interestCents: number | null } {
  if (terms.balanceCents === 0) return { text: 'Paid off', interestCents: null }
  const paid = payoff(terms, toMonthIndex(plan.startMonth))
  if (!paid || paid.month >= resolveDateRef({ at: 'planEnd' }, plan)) {
    return { text: 'Still owed at the end of the plan', interestCents: null }
  }
  return { text: `Paid off in ${formatMonth(paid.month)} if every payment is made`, interestCents: paid.interestCents }
}

/** What the form says about a loan as it is typed. */
export function payoffLine(plan: PlanDoc, terms: Terms): string {
  const { text, interestCents: interest } = outlook(plan, terms)
  return interest === null ? `${text}.` : `${text}. About ${formatMoney(interest)} of interest from now.`
}

export function loanRow(plan: PlanDoc, loan: Loan) {
  return {
    owed: `${formatMoney(loan.balanceCents)} owed`,
    type: LOAN_KINDS.find(({ id }) => id === loan.kind)!.label,
    payment: `${formatMoney(loan.paymentCents)} a month at ${formatRate(loan.annualRate)}%`,
    payoff: outlook(plan, loan).text,
  }
}

/** Why a payment is refused, or null when it lowers the balance. */
export function interestProblem(terms: Terms): string | null {
  if (coversInterest(terms)) return null
  const interest = formatMoney(interestCents(terms.balanceCents, terms.annualRate))
  return `This payment does not cover the interest of about ${interest} a month, so the debt would never be paid off. Enter a higher payment.`
}

/** The repeating expenses that run in the first month of the plan, any of which may include a loan's payment. */
export function expensesToOffer(plan: PlanDoc): Expense[] {
  const start = toMonthIndex(plan.startMonth)
  return plan.expenses.filter(
    (expense) =>
      expense.frequency !== 'once' &&
      resolveDateRef(expense.start, plan) <= start &&
      resolveDateRef(expense.end, plan) > start,
  )
}

/** The expense with that id, or the only one there is to choose. */
export function pickExpense(offered: Expense[], id: string): Expense | null {
  return offered.length === 1 ? offered[0]! : (offered.find((expense) => expense.id === id) ?? null)
}

/** To the cent, because a lowered amount need not be a whole one. */
const exactly = (cents: number) => `$${formatAmount(cents)}`

/** What lowering the expense by the payment would do. There is no label when it cannot be done. */
export function lowering(expense: Expense, paymentCents: number): { text: string; lowerLabel: string | null } {
  const { name, amountCents, frequency } = expense
  const lowered = lowerExpense(expense, paymentCents)
  if (lowered === null) {
    return {
      text: `${name} is ${exactly(amountCents)} ${HOW_OFTEN[frequency]}, less than this payment. Choose another expense, or save and lower your spending yourself.`,
      lowerLabel: null,
    }
  }
  return {
    text: `${name} would go from ${exactly(amountCents)} to ${exactly(lowered)} ${HOW_OFTEN[frequency]}.`,
    lowerLabel: `Lower it to ${exactly(lowered)}`,
  }
}
