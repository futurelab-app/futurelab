const MILLION = 1_000_000n

/** Rounds half away from zero and never returns negative zero. */
export function roundCents(value: number): number {
  const magnitude = Math.round(Math.abs(value))
  return value < 0 && magnitude !== 0 ? -magnitude : magnitude
}

/** The share of a yearly amount posted in a calendar month (1 to 12). Twelve months add up to the yearly amount. */
export function splitAnnualCents(annualCents: number, calendarMonth: number): number {
  // Only the remainder is divided, so a very large amount is not multiplied past the exact numbers.
  const remainder = annualCents % 12
  const upTo = (months: number) => ((annualCents - remainder) / 12) * months + roundCents((remainder * months) / 12)
  return upTo(calendarMonth) - upTo(calendarMonth - 1)
}

/** The amount after growth at a yearly rate, rounded once. The rate is read as whole millionths. */
export function growCents(cents: number, annualRate: number, months: number): number {
  const millionths = Math.round(annualRate * 1_000_000)
  if (months % 12 !== 0) return roundCents(cents * (1 + millionths / 1_000_000) ** (months / 12))

  // Exact half cents occur after whole years, and floating point rounds some of them the wrong way.
  const years = BigInt(months / 12)
  const numerator = BigInt(cents) * (MILLION + BigInt(millionths)) ** years
  const denominator = MILLION ** years
  const magnitude = numerator < 0n ? -numerator : numerator
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n)
  return Number(numerator < 0n ? -rounded : rounded)
}

/** A share of an amount of zero or more, rounded half up. The share is read as whole millionths. */
export function shareCents(cents: number, share: number): number {
  const millionths = BigInt(Math.round(share * 1_000_000))
  return Number((BigInt(cents) * millionths + MILLION / 2n) / MILLION)
}

/** A month of loan interest: the balance times a twelfth of the yearly rate, rounded half up. */
export function interestCents(balanceCents: number, annualRate: number): number {
  const millionths = BigInt(Math.round(annualRate * 1_000_000))
  return Number((BigInt(balanceCents) * millionths + 6n * MILLION) / (12n * MILLION))
}
