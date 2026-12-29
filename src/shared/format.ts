const USD = { style: 'currency', currency: 'USD' } as const
const wholeDollars = new Intl.NumberFormat('en-US', { ...USD, maximumFractionDigits: 0, minimumFractionDigits: 0 })
const threeFigures = new Intl.NumberFormat('en-US', { ...USD, maximumSignificantDigits: 3 })
const monthAndYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function formatMoney(cents: number): string {
  return wholeDollars.format(cents / 100)
}

export function formatRoundedMoney(cents: number): string {
  return Math.abs(cents) < 100_000 ? formatMoney(cents) : threeFigures.format(cents / 100)
}

export function formatMonth(month: number): string {
  return monthAndYear.format(Date.UTC(Math.floor(month / 12), month % 12, 1))
}
