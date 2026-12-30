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

const day = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
const clockTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

/** "March 14, 2027", the day on this device of a stored time. */
export function formatDate(time: string): string {
  return day.format(new Date(time))
}

/** "March 14, 2027, 2:05 PM", on this device's clock. */
export function formatDateTime(time: string): string {
  return `${formatDate(time)}, ${clockTime.format(new Date(time))}`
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

/** Dollars and cents, "−$1,234.50", worked in whole cents so that the largest amounts keep theirs. */
export function formatCents(cents: number): string {
  const size = Math.abs(cents)
  const rest = size % 100
  return `${cents < 0 ? '−' : ''}$${grouped.format((size - rest) / 100)}.${String(rest).padStart(2, '0')}`
}
