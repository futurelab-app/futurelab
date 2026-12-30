import { growCents } from '@/domain/money'

/** An income, expense or set saving with every date and rate resolved. */
export type CompiledItem = {
  id: string
  /** Posts in the months from start up to, not including, end. */
  start: number
  end: number
  /** The amount before growth in each calendar month, January first. */
  amounts: number[]
  growthRate: number
  /** The month the amount is entered for, from which its growth is counted. */
  baseMonth: number
}

/** The amount an item posts in a month. It can be too large to be exact, which the caller checks. */
export function amountDue(item: CompiledItem, month: number): number {
  if (month < item.start || month >= item.end) return 0
  const cents = item.amounts[month % 12]!
  return cents === 0 ? 0 : growCents(cents, item.growthRate, month - item.baseMonth)
}

/** The monthly rate that compounds to exactly the yearly rate over 12 months. */
export function monthlyRate(annual: number): number {
  return (1 + annual) ** (1 / 12) - 1
}

/** What one unit grows to over a number of months. For price indexes only: amounts grow through growCents. */
export function growthFactor(annual: number, months: number): number {
  return (1 + annual) ** (months / 12)
}

/** The share of a balance taken each month, so that 12 months take exactly the yearly fee. */
export function monthlyFeeRate(annual: number): number {
  return 1 - (1 - annual) ** (1 / 12)
}
