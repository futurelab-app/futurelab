import { MAX_START_AGE, MIN_START_AGE } from '@/domain/plan'
import { formatRate } from '@/shared/format'
import type { ParseError } from '@/shared/parse'

// The words for a refused entry, kept here so that two forms never say it differently.

const MONEY_ERRORS: Record<Exclude<ParseError, 'empty'>, string> = {
  notANumber: 'Enter an amount such as 5,000.',
  tooSmall: 'Enter zero or more.',
  tooLarge: 'Enter an amount up to $1 trillion.',
}

export function moneyError(field: string, error: ParseError): string {
  return error === 'empty' ? `Enter ${field}.` : MONEY_ERRORS[error]
}

export function wholeAgeError(field: string, error: ParseError, min: number, max: number): string {
  return error === 'empty' ? `Enter ${field}.` : `Enter a whole age from ${min} to ${max}.`
}

export function birthYearError(startMonth: number): string {
  const startYear = Math.floor(startMonth / 12)
  return `Enter a birth year from ${startYear - MAX_START_AGE} to ${startYear - MIN_START_AGE}.`
}

/** The limits are fractions, as a plan stores a rate. */
export function percentError(field: string, error: ParseError, limits: { min: number; max: number }): string {
  return error === 'empty'
    ? `Enter ${field}.`
    : `Enter a percentage from ${formatRate(limits.min)} to ${formatRate(limits.max)}.`
}
