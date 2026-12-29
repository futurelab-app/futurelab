import { MAX_CENTS } from '@/domain/plan'

export type ParseError = 'empty' | 'notANumber' | 'tooSmall' | 'tooLarge'
export type Parsed = { ok: true; value: number } | { ok: false; error: ParseError }

const fail = (error: ParseError): Parsed => ({ ok: false, error })

function within(value: number, min: number, max: number): Parsed {
  if (value < min) return fail('tooSmall')
  return value > max ? fail('tooLarge') : { ok: true, value }
}

// Commas must group thousands, so that "1,5" is rejected and not read as 15.
const DECIMAL = /^(-?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/

/**
 * The number as a whole count of its last kept decimal place, rounded half away from zero. It is built from the digits,
 * because a fraction such as 1.005 has no exact binary form.
 */
function readDecimal(text: string, places: number): { units: number; belowZero: boolean } | null {
  const match = DECIMAL.exec(text)
  if (!match) return null
  const [, sign, whole = '', fraction = ''] = match
  if (!whole && !fraction) return null
  const digits = fraction.padEnd(places + 1, '0')
  const magnitude = Number(whole.replaceAll(',', '') + digits.slice(0, places)) + (digits.charAt(places) >= '5' ? 1 : 0)
  // Subtracting from zero, so that "-0" does not become negative zero.
  return { units: sign ? 0 - magnitude : magnitude, belowZero: !!sign && /[1-9]/.test(whole + fraction) }
}

/** Typed dollars as whole cents, from zero to the largest amount a plan holds. */
export function parseMoney(text: string): Parsed {
  const typed = text.trim()
  if (!typed) return fail('empty')
  const number = readDecimal(typed.replace(/^(-?)\$/, '$1'), 2)
  if (!number) return fail('notANumber')
  // "-0.001" rounds to no cents, but it was still typed as less than zero.
  return number.belowZero ? fail('tooSmall') : within(number.units, 0, MAX_CENTS)
}

/** A typed percentage as a fraction, kept to a millionth. `min` and `max` are fractions too. */
export function parsePercent(text: string, min: number, max: number): Parsed {
  const typed = text.trim()
  if (!typed) return fail('empty')
  const number = readDecimal(typed.replace(/\s*%$/, ''), 4)
  return number ? within(number.units / 1_000_000, min, max) : fail('notANumber')
}

export function parseWholeNumber(text: string, min: number, max: number): Parsed {
  const typed = text.trim()
  if (!typed) return fail('empty')
  // Adding zero turns the negative zero of "-0" into zero.
  return /^-?\d+$/.test(typed) ? within(Number(typed) + 0, min, max) : fail('notANumber')
}
