import { describe, expect, it } from 'vitest'
import { PLAN_SCHEMA_VERSION } from '@/domain/plan'
import { isNewerFormat, migratePlan } from '@/domain/planMigrations'
import { simulatePlan } from '@/engines/projection/simulate'
import { rollUpYears } from '@/engines/projection/summary'
import fixture from '../fixtures/plan-format-1.json'
import wholePlan from '../fixtures/plan-format-2.json'
import { FORMAT_1_GOLDEN } from './format1Golden'
import { NEWER_FORMAT } from './newer'
import { plan } from './plans'

const RECORDS = FORMAT_1_GOLDEN.map(({ name, record }) => ({ name, record: record as typeof fixture }))

function upgraded(raw: unknown) {
  const migrated = migratePlan(raw)
  if (migrated.status !== 'current') throw new Error(migrated.status)
  return migrated.plan
}

describe('upgrading a plan of the first format', () => {
  it.each(RECORDS)('adds the new fields to $name and changes nothing else', ({ record }) => {
    const firstCash = record.accounts.find((account) => account.type === 'cash')!

    expect(upgraded(structuredClone(record))).toStrictEqual({
      ...record,
      schemaVersion: PLAN_SCHEMA_VERSION,
      changedAt: null,
      accounts: record.accounts.map((account) => ({ ...account, balanceMonth: null })),
      incomes: record.incomes.map((income) => ({ ...income, payMonth: null })),
      expenses: record.expenses.map((expense) => ({ ...expense, payMonth: null })),
      cashToKeep: { value: firstCash.openingCents, source: 'default' },
      contributions: [],
      leftover: null,
      loans: [],
      properties: [],
    })
  })

  it('keeps the balance of the first cash account, wherever it is in the list', () => {
    const { record } = RECORDS.find((item) => item.record.accounts[0]!.type !== 'cash')!

    expect(record.accounts.filter((account) => account.type === 'cash').length).toBeGreaterThan(1)
    expect(upgraded(record).cashToKeep).toEqual({ value: 640_000, source: 'default' })
  })

  it.each(RECORDS)('leaves $name as it was given, and does not upgrade it twice', ({ record }) => {
    const given = structuredClone(record)
    const once = upgraded(given)

    expect(given).toEqual(record)
    expect(upgraded(structuredClone(once))).toStrictEqual(once)
  })

  const withoutCash = fixture.accounts.filter((account) => account.type !== 'cash')

  it.each([
    ['has no accounts', { ...fixture, accounts: undefined }],
    ['has an empty list of accounts', { ...fixture, accounts: [] }],
    ['has text for accounts', { ...fixture, accounts: 'damaged' }],
    ['has a number for accounts', { ...fixture, accounts: 7 }],
    ['has nothing in its accounts', { ...fixture, accounts: [null, 7, 'cash'] }],
    ['has no cash account', { ...fixture, accounts: withoutCash }],
    [
      'has a cash account without a balance',
      { ...fixture, accounts: [{ ...fixture.accounts[0], openingCents: null }] },
    ],
  ])('cannot read one that %s', (_, record) => {
    expect(migratePlan(record)).toEqual({ status: 'unreadable' })
  })
})

describe('a stored plan with every kind of money', () => {
  it('needs no upgrade', () => {
    expect(migratePlan(structuredClone(wholePlan))).toStrictEqual({ status: 'current', plan: wholePlan })
  })

  it('projects the same yearly totals', () => {
    const outcome = simulatePlan(upgraded(structuredClone(wholePlan)))
    if (!outcome.ok) throw new Error(outcome.reason)
    const years = rollUpYears(outcome.projection, 'future').map((row) => [
      row.year,
      row.incomeCents,
      row.matchCents,
      row.savedCents,
      row.loanPaymentCents,
      row.spendingCents,
      row.netWorthCents,
    ])
    // The first year, the car loan's last, the first after retirement, the mortgage's last, the one after, and the end.
    const chosen = [2027, 2031, 2047, 2056, 2057, 2081]

    expect(outcome.projection.firstShortfallMonth).toBeNull()
    expect(years.filter(([year]) => chosen.includes(year!))).toEqual([
      [2027, 9_604_727, 273_084, 1_240_267, 2_760_000, 2_148_778, 30_538_692],
      [2031, 10_601_821, 301_431, 1_334_763, 2_667_224, 2_371_849, 65_930_244],
      [2047, 0, 0, 0, 2_280_000, 3_521_023, 365_248_115],
      [2056, 0, 0, 0, 1_861_517, 4_397_274, 539_852_435],
      [2057, 0, 0, 0, 0, 4_507_207, 564_673_705],
      [2081, 0, 0, 0, 0, 8_152_302, 1_789_933_932],
    ])
  })
})

describe('a plan of a newer format', () => {
  const current = plan(12)

  it('is shown when it still fits', () => {
    const newer = { ...current, schemaVersion: NEWER_FORMAT }

    expect(isNewerFormat(newer)).toBe(true)
    expect(migratePlan(newer)).toEqual({ status: 'newer', plan: current })
  })

  it('cannot be read when it does not fit, and is still known to be newer', () => {
    const newer = { ...current, schemaVersion: NEWER_FORMAT, goals: [] }

    expect(migratePlan(newer)).toEqual({ status: 'unreadable' })
    expect(isNewerFormat(newer)).toBe(true)
    expect(isNewerFormat(current)).toBe(false)
    expect(isNewerFormat(fixture)).toBe(false)
  })
})
