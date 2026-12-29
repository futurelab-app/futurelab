const USD = { style: 'currency', currency: 'USD' } as const
const wholeDollars = new Intl.NumberFormat('en-US', {
  ...USD,
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
  // A loss of under half a dollar shows as $0, not -$0.
  signDisplay: 'negative',
})
const threeFigures = new Intl.NumberFormat('en-US', { ...USD, maximumSignificantDigits: 3 })
const monthAndYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function formatMoney(cents: number): string {
  return wholeDollars.format(cents / 100)
}

export function formatRoundedMoney(cents: number): string {
  return Math.abs(cents) < 100_000 ? formatMoney(cents) : threeFigures.format(cents / 100)
}

const monthDate = (month: number) => Date.UTC(Math.floor(month / 12), month % 12, 1)

export function formatMonth(month: number): string {
  return monthAndYear.format(monthDate(month))
}

const shortMonthAndYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortMonthName = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })

/** "Mar 2061". */
export function formatShortMonth(month: number): string {
  return shortMonthAndYear.format(monthDate(month))
}

/** "Mar". */
export function formatMonthName(month: number): string {
  return shortMonthName.format(monthDate(month))
}

const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4, useGrouping: false })

/** A rate as a percentage, without the sign. It shows every decimal that a typed percentage keeps. */
export function formatRate(rate: number): string {
  return percent.format(rate * 100)
}

const grouped = new Intl.NumberFormat('en-US')

/** An amount of zero or more as a money field holds it: no currency sign, and cents only when there are any. */
export function formatAmount(cents: number): string {
  const rest = cents % 100
  const dollars = grouped.format((cents - rest) / 100)
  return rest === 0 ? dollars : `${dollars}.${String(rest).padStart(2, '0')}`
}
