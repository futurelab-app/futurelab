import { roundCents } from './money'
import type { Expense, Loan, Property } from './plan'

type Kind<Id> = { id: Id; label: string; description: string }

/** Every type of property, in the order it is offered. */
export const PROPERTY_KINDS: readonly Kind<Property['kind']>[] = [
  { id: 'home', label: 'Home you live in', description: 'The house or apartment you own.' },
  {
    id: 'otherRealEstate',
    label: 'Other real estate',
    description: 'A rental, land or second home. Enter any rent as income.',
  },
  { id: 'vehicle', label: 'Car or other vehicle', description: 'What you could sell it for today.' },
  { id: 'other', label: 'Other valuable property', description: 'A business share, collectibles or anything else.' },
]

/** Every type of loan or debt, in the order it is offered. */
export const LOAN_KINDS: readonly Kind<Loan['kind']>[] = [
  { id: 'mortgage', label: 'Mortgage', description: 'A loan for a home.' },
  { id: 'auto', label: 'Car loan', description: 'A loan for a car or other vehicle.' },
  { id: 'student', label: 'Student loan', description: 'Money borrowed for school.' },
  { id: 'personal', label: 'Personal loan', description: 'A loan for anything else.' },
  { id: 'creditCard', label: 'Credit card balance', description: 'Only a balance you carry from month to month.' },
  { id: 'medical', label: 'Medical debt', description: 'Money owed for care.' },
  { id: 'other', label: 'Other debt', description: 'Anything else you owe.' },
]

const PER_YEAR = { monthly: 12, yearly: 1, weekly: 52, biweekly: 26 } as const

/**
 * What an expense comes to once a year of loan payments is taken out of it, in the expense's own frequency. Null when
 * a year of it is less than that, and for a one-time expense, which has no year.
 */
export function lowerExpense(
  { amountCents, frequency }: Pick<Expense, 'amountCents' | 'frequency'>,
  paymentCents: number,
): number | null {
  if (frequency === 'once') return null
  const times = PER_YEAR[frequency]
  const left = times * amountCents - 12 * paymentCents
  return left < 0 ? null : roundCents(left / times)
}
