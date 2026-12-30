import { interestCents } from './money'
import type { Loan } from './plan'

/** The longest payoff that is given: 120 years. */
const MAX_MONTHS = 1_440

type Terms = Pick<Loan, 'balanceCents' | 'annualRate' | 'paymentCents'>

export function coversInterest({ balanceCents, annualRate, paymentCents }: Terms): boolean {
  return paymentCents > interestCents(balanceCents, annualRate)
}

/**
 * The month the balance reaches zero when the first payment is made in the start month, and all the interest
 * until then. Null when that takes more than 1,440 months or never happens.
 */
export function payoff(loan: Terms, startMonth: number): { month: number; interestCents: number } | null {
  let owed = loan.balanceCents
  // A payment that does not cover the first month's interest never lowers the balance, and interest on a
  // balance that keeps growing soon passes the exact numbers.
  if (owed > 0 && !coversInterest(loan)) return null

  let interest = 0
  for (let month = startMonth; month < startMonth + MAX_MONTHS; month++) {
    const charged = interestCents(owed, loan.annualRate)
    interest += charged
    owed += charged - Math.min(owed + charged, loan.paymentCents)
    if (owed === 0) return { month, interestCents: interest }
  }
  return null
}
