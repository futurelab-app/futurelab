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
