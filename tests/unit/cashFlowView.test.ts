import { describe, expect, it } from 'vitest'
import type { Frequency } from '@/domain/plan'
import {
  amountPhrase,
  checkDates,
  datePhrase,
  otherUnitPhrase,
  rowNote,
  type CashFlow,
} from '@/features/firelab/services/cashFlowView'
import { ME, from, member, plan, starter } from './plans'

// Born January 1960 and retiring at 67, in a plan that starts in January 2027, when they are 67.
const retiringNow = starter({})
const retiringAt = (retirementAge: number) => ({
  ...retiringNow,
  members: [{ ...retiringNow.members[0]!, retirementAge }],
})
const retiringLater = retiringAt(70)

const now = { at: 'planStart' as const }
const end = { at: 'planEnd' as const }
const retirement = { at: 'retirement' as const, memberId: retiringNow.members[0]!.id }
const atAge = (age: number) => ({ at: 'age' as const, age, memberId: retiringNow.members[0]!.id })

const flow = (change: Partial<CashFlow> = {}): CashFlow => ({
  amountCents: 100_000,
  frequency: 'monthly',
  growth: { kind: 'none' },
  start: now,
  end,
  ...change,
})
const once = (start: CashFlow['start']) => flow({ frequency: 'once', start })

describe('the date phrase', () => {
  it.each([
    ['Now until retirement', { end: retirement }],
    ['Now to the end of the plan', {}],
    ['Now until age 70', { end: atAge(70) }],
    ['Now until March 2030', { end: from('2030-03') }],
    ['From March 2030 until age 60', { start: from('2030-03'), end: atAge(60) }],
    ['From age 70 until the end of the plan', { start: atAge(70) }],
    ['From retirement until the end of the plan', { start: retirement }],
  ])('reads "%s"', (phrase, change) => {
    expect(datePhrase(retiringNow, flow(change))).toBe(phrase)
  })

  it.each([
    ['Once, in June 2030', from('2030-06')],
    ['Once, at age 70', atAge(70)],
    ['Once, at retirement', retirement],
  ])('reads "%s" for a one-time amount, whatever its end', (phrase, start) => {
    expect(datePhrase(retiringNow, once(start))).toBe(phrase)
  })
})

describe('the amount phrase', () => {
  it.each<[Frequency, number, string, string | null]>([
    ['monthly', 600_000, '$6,000 per month', 'About $72,000 a year'],
    ['yearly', 2_400_000, '$24,000 per year', 'About $2,000 a month'],
    ['weekly', 10_000, '$100 every week', 'About $5,200 a year'],
    ['biweekly', 200_000, '$2,000 every two weeks', 'About $52,000 a year'],
    ['once', 5_000_000, '$50,000 one time', null],
  ])('says how often a %s amount comes, and echoes the other unit', (frequency, amountCents, phrase, other) => {
    const item = flow({ frequency, amountCents })

    expect([amountPhrase(item), otherUnitPhrase(item)]).toEqual([phrase, other])
  })
})

describe('checking the dates', () => {
  const problem = (field: 'start' | 'end', message: string) => ({ field, message })
  const order = problem('end', 'End must be after start.')

  it.each([
    ['the same month', { start: from('2030-06'), end: from('2030-06') }],
    ['an earlier month', { start: from('2030-06'), end: from('2029-01') }],
    ['the month the plan starts', { end: from('2027-01') }],
    ['the current age', { end: atAge(67) }],
    ['retirement, for something that starts later', { start: atAge(70), end: retirement }],
  ])('wants the end after the start, not %s', (_, change) => {
    expect(checkDates(retiringNow, flow(change))).toEqual(order)
  })

  it('wants a date in the plan, counted from its own start month', () => {
    const month = 'Choose January 2027 or later.'

    expect(checkDates(retiringNow, flow({ start: from('2026-12') }))).toEqual(problem('start', month))
    expect(checkDates(retiringNow, flow({ end: from('2026-12') }))).toEqual(problem('end', month))
    expect(checkDates(retiringNow, once(from('2026-12')))).toEqual(problem('start', month))
    expect(checkDates({ ...retiringNow, startMonth: '2028-03' }, flow({ start: from('2028-02') }))).toEqual(
      problem('start', 'Choose March 2028 or later.'),
    )
  })

  it('wants an age that has not passed', () => {
    const age = 'Choose an age of 67 or older.'

    expect(checkDates(retiringNow, flow({ start: atAge(66) }))).toEqual(problem('start', age))
    expect(checkDates(retiringNow, flow({ end: atAge(66) }))).toEqual(problem('end', age))
    expect(checkDates(retiringNow, flow({ start: atAge(67) }))).toBeNull()
  })

  it('wants an age whose birth month is still to come for a one-time amount', () => {
    // Born June 1960 and 66 in January 2027: age 66 began in June 2026.
    const june = { ...retiringNow, members: [{ ...retiringNow.members[0]!, birthMonth: '1960-06' }] }

    expect(checkDates(june, once(atAge(66)))).toEqual(problem('start', 'Choose an age of 67 or older.'))
    expect(checkDates(june, once(atAge(67)))).toBeNull()
    expect(checkDates(june, flow({ start: atAge(66) }))).toBeNull()
  })

  it.each([
    ['now until retirement, which is now', retiringNow, flow({ end: retirement })],
    ['now until a retirement already past', retiringAt(60), flow({ end: retirement })],
    ['once at a retirement already past', retiringAt(60), once(retirement)],
  ])('leaves %s to the note on the row', (_, saved, item) => {
    expect(checkDates(saved, item)).toBeNull()
  })

  it.each([
    ['from now to the end of the plan', flow()],
    ['until a later retirement', flow({ end: retirement })],
    ['a one-time amount, whose end does not count', flow({ frequency: 'once', start: from('2030-06'), end: now })],
  ])('accepts %s', (_, item) => {
    expect(checkDates(retiringLater, item)).toBeNull()
  })
})

describe('the note on a row', () => {
  const PASSED = 'Not counted: retirement is before the plan starts.'
  const NEVER = 'Never happens with your current retirement age.'
  const OUTSIDE = 'Never happens: these dates are outside the plan.'

  it.each([
    ['ends at a retirement before the plan starts', retiringAt(60), flow({ end: retirement }), PASSED],
    ['ends at a retirement as the plan starts', retiringNow, flow({ end: retirement }), PASSED],
    ['is a one-time amount at a retirement already past', retiringAt(60), once(retirement), PASSED],
    ['starts at 70 and ends at retirement at 67', retiringNow, flow({ start: atAge(70), end: retirement }), NEVER],
    ['starts at retirement and ends before it', retiringLater, flow({ start: retirement, end: atAge(68) }), NEVER],
    ['starts after the plan ends', retiringNow, flow({ start: atAge(100) }), OUTSIDE],
    ['is a one-time amount before the plan', retiringNow, once(from('2026-01')), OUTSIDE],
    ['ends at a later retirement', retiringLater, flow({ end: retirement }), null],
    ['is a one-time amount in the first month', retiringNow, once(retirement), null],
    ['starts at retirement, already past', retiringAt(60), flow({ start: retirement }), null],
  ])('for something that %s', (_, saved, item, note) => {
    expect(rowNote(saved, item)).toBe(note)
  })

  it('takes the retirement age of the plan it is given', () => {
    const item = flow({ end: { at: 'retirement', memberId: ME } })

    expect(rowNote(plan(24, { members: [member('1960-01', 68, 70)] }), item)).toBeNull()
    expect(rowNote(plan(24, { members: [member('1960-01', 60, 70)] }), item)).toBe(PASSED)
  })
})
