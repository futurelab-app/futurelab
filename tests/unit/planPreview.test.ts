import { describe, expect, it } from 'vitest'
import { planSchema, type PlanDoc } from '@/domain/plan'
import type { PlanVersion } from '@/domain/planVersion'
import { droppedVersions, netWorthAtStart, previewRows, samePlan } from '@/features/firelab/services/planPreview'
import { account, expense, investment, loan, plan, property, START } from './plans'

// $1,000 cash, a $50,000 401(k), a $400,000 home, a $20,000 loan and $3,000 a month of spending.
const household = (change: Partial<PlanDoc> = {}) =>
  plan(120, {
    accounts: [account('cash', 'cash', 1_000), account('401k', '401k', 50_000)],
    properties: [property()],
    loans: [loan({ balanceCents: 2_000_000 })],
    expenses: [expense({ amountCents: 300_000 })],
    ...change,
  })

const values = (input: PlanDoc, versions: number | null = null) =>
  Object.fromEntries(previewRows({ plan: input, versions }, null, 'today').map((row) => [row.label, row.value]))

const differing = (a: PlanDoc, b: PlanDoc) =>
  previewRows({ plan: a, versions: 2 }, { plan: b, versions: 2 }, 'today')
    .filter((row) => row.different)
    .map((row) => row.label)

const version = (day: number, name = 'kept'): PlanVersion => ({
  savedAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  reason: 'restart',
  plan: plan(120, { id: name }),
})

const days = (count: number, from: number, name?: string) =>
  Array.from({ length: count }, (_, index) => version(from + index, name))

describe('the figures of a preview', () => {
  it('lists them in order for a plan', () => {
    expect(previewRows({ plan: household(), versions: 3 }, null, 'today').map(({ label }) => label)).toEqual([
      'Plan starts',
      'Accounts',
      'Account balances',
      'Property',
      'Debts',
      'Net worth at the start',
      'Yearly spending',
      'Earlier versions',
      'Result',
    ])
  })

  it('adds up what the plan holds at its start', () => {
    expect(values(household(), 3)).toMatchObject({
      'Plan starts': 'January 2027',
      Accounts: '2',
      'Account balances': '$51,000',
      Property: '$400,000',
      Debts: '$20,000',
      'Net worth at the start': '$431,000',
      'Yearly spending': '$36,000',
      'Earlier versions': '3',
    })
    expect(netWorthAtStart(household())).toBe('$431,000')
  })

  it('has no row of earlier versions where there is no count', () => {
    expect(values(household())).not.toHaveProperty('Earlier versions')
  })

  it.each([
    ['monthly', '$1,200'],
    ['yearly', '$100'],
    ['weekly', '$5,200'],
    ['biweekly', '$2,600'],
    ['once', '$0'],
  ] as const)('counts a %s expense of 100 dollars as %s a year', (frequency, yearly) => {
    const input = household({ expenses: [expense({ amountCents: 10_000, frequency })] })

    expect(values(input)['Yearly spending']).toBe(yearly)
  })

  it('counts only the expenses that run in the first month', () => {
    const input = household({
      expenses: [
        expense({ id: 'now', amountCents: 10_000, start: { at: 'month', month: START } }),
        expense({ id: 'later', amountCents: 20_000, start: { at: 'month', month: '2027-02' } }),
        expense({ id: 'over', amountCents: 40_000, end: { at: 'month', month: START } }),
      ],
    })

    expect(values(input)['Yearly spending']).toBe('$1,200')
  })

  it('gives the sentence that the results give', () => {
    const lasting = plan(120, { accounts: investment(10_000) })

    expect(values(lasting).Result).toBe('Your money lasts until age\u00a095.')
    expect(values(plan(120)).Result).toBe('Nothing to project yet.')
  })

  it('says so where the numbers are too large to calculate, and still lists the rest', () => {
    const huge = plan(900, {
      accounts: investment(1_000_000_000_000),
      assumptions: {
        ...plan(1).assumptions,
        investmentReturn: { value: 0.5, source: 'entered' },
      },
    })

    expect(values(huge)).toMatchObject({
      'Account balances': '$1,000,000,000,000',
      Result:
        'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.',
    })
  })
})

describe('comparing two plans', () => {
  it('marks the rows that differ', () => {
    const richer = household({ accounts: [account('cash', 'cash', 2_000), account('401k', '401k', 50_000)] })

    // This household runs short, and the sentence names the total.
    expect(differing(household(), richer)).toEqual(['Account balances', 'Net worth at the start', 'Result'])
    expect(differing(household(), household())).toEqual([])
  })

  it('marks a different count of earlier versions', () => {
    const rows = previewRows({ plan: household(), versions: 2 }, { plan: household(), versions: 5 }, 'today')

    expect(rows.filter((row) => row.different).map((row) => row.label)).toEqual(['Earlier versions'])
  })

  it('takes plans that differ only in revision and last change as the same', () => {
    const later = planSchema.parse({ ...household(), revision: 9, changedAt: '2027-01-02T00:00:00.000Z' })

    expect(samePlan(household(), later)).toBe(true)
  })

  it.each([
    ['another id', { id: 'other' }],
    ['another start month', { startMonth: '2027-02' }],
    ['another amount of cash to keep', { cashToKeep: { value: 1, source: 'entered' as const } }],
    ['another account name', { accounts: [account('cash', 'cash', 1_000), account('other', '401k', 50_000)] }],
  ])('does not take %s as the same', (_, change) => {
    expect(samePlan(household(), household(change))).toBe(false)
  })
})

describe('the versions that a restore drops', () => {
  it('counts the stored ones, the ones from the file and the copy of the current plan against ten', () => {
    expect(droppedVersions(days(6, 1), days(7, 10), true)).toBe(4)
  })

  it('drops none while they fit', () => {
    expect(droppedVersions(days(6, 1), days(3, 10), true)).toBe(0)
    expect(droppedVersions([], [], false)).toBe(0)
  })

  it('counts a version that is stored already once', () => {
    expect(droppedVersions(days(8, 1), days(8, 1), true)).toBe(0)
    expect(droppedVersions(days(8, 1), days(8, 1, 'other'), true)).toBe(7)
  })

  it('counts a stored version that cannot be opened', () => {
    expect(droppedVersions([{ ...version(1), plan: null }, ...days(9, 2)], [], true)).toBe(1)
  })
})
