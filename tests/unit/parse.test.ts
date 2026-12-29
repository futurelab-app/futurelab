import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MAX_CENTS } from '@/domain/plan'
import { formatAmount } from '@/shared/format'
import { parseMoney, parsePercent, parseWholeNumber, type Parsed } from '@/shared/parse'

const read = (parsed: Parsed) => (parsed.ok ? parsed.value : parsed.error)

describe('typed money', () => {
  const money = (text: string) => read(parseMoney(text))

  it.each(['5,000', '$5,000', ' 5000 ', '5000.00', '$5000'])('reads %j as 500000 cents', (text) => {
    expect(money(text)).toBe(500_000)
  })

  it.each([
    ['0', 0],
    ['-0', 0],
    ['0.1', 10],
    ['.5', 50],
    ['5.', 500],
    ['$5,000.50', 500_050],
    ['1,234,567.89', 123_456_789],
    // Digits are read as they are: as binary fractions, these two would round down.
    ['1.005', 101],
    ['2.675', 268],
    ['1.0049999999', 100],
  ])('reads %j as %i cents', (text, cents) => {
    expect(money(text)).toBe(cents)
  })

  it.each(['1000000000000', '1,000,000,000,000.00'])('accepts the largest amount, typed as %j', (text) => {
    expect(money(text)).toBe(MAX_CENTS)
  })

  it.each(['1000000000000.01', '1000000000000.005', '9'.repeat(400)])('calls %j too large', (text) => {
    expect(money(text)).toBe('tooLarge')
  })

  it.each(['-5', '-$5', '-0.01', '-0.001'])('calls %j too small', (text) => {
    expect(money(text)).toBe('tooSmall')
  })

  it.each(['', '   '])('calls %j empty', (text) => {
    expect(money(text)).toBe('empty')
  })

  it.each([
    '1,00',
    '1,0000',
    '10,00.5',
    ',500',
    '12abc',
    '1e5',
    '.',
    '$',
    '-',
    '--5',
    '$$5',
    '5 000',
    '5%',
    '0x10',
    'Infinity',
  ])('does not take %j for a number', (text) => {
    expect(money(text)).toBe('notANumber')
  })

  it('reads back every amount it writes, to the cent', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_CENTS }), (cents) => {
        expect(money(formatAmount(cents))).toBe(cents)
      }),
    )
  })
})

describe('an amount written for a money field', () => {
  it.each([
    [0, '0'],
    [5, '0.05'],
    [500_000, '5,000'],
    [500_050, '5,000.50'],
    [MAX_CENTS, '1,000,000,000,000'],
  ])('writes %i cents as %j', (cents, text) => {
    expect(formatAmount(cents)).toBe(text)
  })
})

describe('typed percentages', () => {
  const percent = (text: string) => read(parsePercent(text, -0.5, 0.5))

  it.each([
    ['6', 0.06],
    ['6%', 0.06],
    [' 6 % ', 0.06],
    ['6.25', 0.0625],
    ['-3.5', -0.035],
    ['3.4', 0.034],
    ['0', 0],
    ['-0', 0],
  ])('reads %j as %d', (text, fraction) => {
    expect(percent(text)).toBe(fraction)
  })

  it.each([
    ['50', 0.5],
    ['-50', -0.5],
  ])('includes the limit %j', (text, fraction) => {
    expect(percent(text)).toBe(fraction)
  })

  it.each([
    ['50.01', 'tooLarge'],
    ['-50.01', 'tooSmall'],
    ['', 'empty'],
    ['%', 'notANumber'],
    ['$6', 'notANumber'],
    ['6%%', 'notANumber'],
    ['six', 'notANumber'],
  ])('calls %j %s', (text, error) => {
    expect(percent(text)).toBe(error)
  })
})

describe('typed whole numbers', () => {
  const whole = (text: string) => read(parseWholeNumber(text, 16, 100))

  it.each([
    ['67', 67],
    [' 67 ', 67],
    ['16', 16],
    ['100', 100],
  ])('reads %j as %i', (text, value) => {
    expect(whole(text)).toBe(value)
  })

  it.each([
    ['15', 'tooSmall'],
    ['-20', 'tooSmall'],
    ['101', 'tooLarge'],
    ['', 'empty'],
    ['67.5', 'notANumber'],
    ['67.', 'notANumber'],
    ['1,000', 'notANumber'],
    ['67a', 'notANumber'],
  ])('calls %j %s', (text, error) => {
    expect(whole(text)).toBe(error)
  })

  it('never gives negative zero', () => {
    expect(read(parseWholeNumber('-0', 0, 5))).toBe(0)
  })
})
