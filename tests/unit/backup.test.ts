import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ACCOUNT_TYPE_IDS } from '@/domain/accountTypes'
import { BACKUP_LIMIT_BYTES, encodeBackup, readBackup, type BackupSettings } from '@/domain/backup'
import {
  EXPENSE_CATEGORIES,
  FEE_LIMITS,
  GROWTH_LIMITS,
  LIST_LIMITS,
  LOAN_RATE_LIMITS,
  MATCH_RATE_LIMITS,
  MAX_CENTS,
  NAME_LIMIT,
  PLAN_SCHEMA_VERSION,
  RETURN_LIMITS,
  SHARE_LIMITS,
  VALUE_CHANGE_LIMITS,
  type Contribution,
  type DateRef,
  type PlanDoc,
} from '@/domain/plan'
import { MAX_VERSIONS, VERSION_REASONS, type PlanVersion } from '@/domain/planVersion'
import fixture from '../fixtures/plan-format-1.json'
import { account, entered, expense, income, ME, plan } from './plans'

const EXPORTED_AT = '2027-01-01T12:00:00.000Z'
const SETTINGS: BackupSettings = { theme: 'dark', dollarMode: 'future' }

/** A plan with one record of every kind. */
const fullPlan = (change: Partial<PlanDoc> = {}) =>
  plan(120, {
    accounts: [
      account('cash', 'checking', 1_000),
      account('work', '401k', 12_345, { annualReturn: 0.05, annualFee: 0.002, balanceMonth: '2027-01' }),
    ],
    incomes: [income({ start: { at: 'age', memberId: ME, age: 90 }, growth: { kind: 'custom', rate: 0.03 } })],
    expenses: [expense({ frequency: 'yearly', payMonth: 4, end: { at: 'month', month: '2030-06' } })],
    contributions: [
      {
        id: 'saving',
        accountId: 'work',
        from: 'paycheck',
        incomeId: 'salary',
        amount: { kind: 'percent', share: 0.1 },
        match: { rate: 0.5, upToShare: 0.06 },
      },
    ],
    leftover: { to: 'account', accountId: 'work' },
    loans: [
      {
        id: 'car',
        ownerId: ME,
        kind: 'auto',
        name: 'Car loan',
        balanceCents: 900_000,
        annualRate: 0.06,
        paymentCents: 30_000,
        balanceMonth: '2027-01',
      },
    ],
    properties: [
      {
        id: 'home',
        ownerId: ME,
        kind: 'home',
        name: 'Home',
        valueCents: 30_000_000,
        change: { kind: 'custom', rate: 0.02 },
        balanceMonth: null,
      },
    ],
    ...change,
  })

const version = (savedAt: string, reason: PlanVersion['reason'], saved = fullPlan()): PlanVersion => ({
  savedAt,
  reason,
  plan: saved,
})

type Content = Parameters<typeof encodeBackup>[0]

const content = (change: Partial<Content> = {}): Content => ({
  kind: 'full',
  plans: [fullPlan()],
  versions: [version('2026-12-01T09:30:00.000Z', 'restart')],
  settings: SETTINGS,
  exportedAt: EXPORTED_AT,
  appVersion: '0.3.0',
  engineVersion: 1,
  ...change,
})

function read(text: string) {
  const result = readBackup(text)
  if (!result.ok) throw new Error(result.reason)
  return result.backup
}

const name = fc.string({ unit: 'binary', minLength: 1, maxLength: NAME_LIMIT }).map((text) => text.slice(0, NAME_LIMIT))
const cents = fc.oneof(fc.constantFrom(0, 1, MAX_CENTS), fc.integer({ min: 0, max: 2_000_000_000 }))
// JSON writes -0 as 0, which is the same amount.
const rate = (limits: { min: number; max: number }) => fc.double({ ...limits, noNaN: true }).map((value) => value || 0)
const month = fc
  .tuple(fc.integer({ min: 1990, max: 2090 }), fc.integer({ min: 1, max: 12 }))
  .map(([year, number]) => `${year}-${String(number).padStart(2, '0')}`)
const maybeMonth = fc.option(month, { nil: null })

const dateRef: fc.Arbitrary<DateRef> = fc.oneof(
  fc.constant({ at: 'planStart' as const }),
  fc.constant({ at: 'planEnd' as const }),
  month.map((value) => ({ at: 'month' as const, month: value })),
  fc.integer({ min: 0, max: 120 }).map((age) => ({ at: 'age' as const, memberId: ME, age })),
  fc.constant({ at: 'retirement' as const, memberId: ME }),
)

const custom = (limits: { min: number; max: number }) =>
  fc.record({ kind: fc.constant('custom' as const), rate: rate(limits) })

const timing = fc
  .record({
    frequency: fc.constantFrom(
      'monthly' as const,
      'yearly' as const,
      'weekly' as const,
      'biweekly' as const,
      'once' as const,
    ),
    payMonth: fc.option(fc.integer({ min: 1, max: 12 }), { nil: null }),
    start: dateRef,
    end: dateRef,
  })
  .map((value) => ({ ...value, payMonth: value.frequency === 'yearly' ? value.payMonth : null }))

const anyIncome = fc
  .record({
    name,
    kind: fc.constantFrom('salary' as const, 'other' as const),
    amountCents: cents,
    growth: fc.oneof(
      fc.constantFrom({ kind: 'planSalaryGrowth' as const }, { kind: 'inflation' as const }, { kind: 'none' as const }),
      custom(GROWTH_LIMITS),
    ),
    timing,
  })
  .map(({ timing: when, ...rest }) => ({ ...rest, ...when }))

const anyExpense = fc
  .record({
    name,
    category: fc.constantFrom(...EXPENSE_CATEGORIES),
    amountCents: cents,
    growth: fc.oneof(
      fc.constantFrom({ kind: 'planExpenseGrowth' as const }, { kind: 'none' as const }),
      custom(GROWTH_LIMITS),
    ),
    timing,
  })
  .map(({ timing: when, ...rest }) => ({ ...rest, ...when }))

const anyContribution = fc
  .record({
    from: fc.constantFrom('paycheck' as const, 'leftover' as const),
    amount: fc.oneof(
      fc.record({ kind: fc.constant('percent' as const), share: rate(SHARE_LIMITS) }),
      fc.record({
        kind: fc.constant('amount' as const),
        cents,
        frequency: fc.constantFrom('monthly' as const, 'yearly' as const, 'weekly' as const, 'biweekly' as const),
        growth: fc.oneof(
          fc.constantFrom({ kind: 'inflation' as const }, { kind: 'none' as const }),
          custom(GROWTH_LIMITS),
        ),
      }),
    ),
    match: fc.option(
      fc.record({ rate: rate(MATCH_RATE_LIMITS), upToShare: fc.option(rate(SHARE_LIMITS), { nil: null }) }),
      { nil: null },
    ),
  })
  .map((value): Omit<Contribution, 'id' | 'accountId'> => ({
    ...value,
    incomeId: 'income-0',
    match: value.from === 'paycheck' ? value.match : null,
  }))

const numbered = <T>(prefix: string, items: T[]) => items.map((item, index) => ({ ...item, id: `${prefix}-${index}` }))

const sourced = <T>(value: fc.Arbitrary<T>) =>
  fc.record({ value, source: fc.constantFrom('default' as const, 'entered' as const) })

const planGrowth = fc.oneof(
  fc.constant({ follow: 'inflation' as const }),
  fc.record({ follow: fc.constant('none' as const), rate: rate(GROWTH_LIMITS) }),
)

const anyPlan: fc.Arbitrary<PlanDoc> = fc
  .record({
    revision: fc.integer({ min: 1, max: 1_000_000 }),
    accounts: fc.array(
      fc.record({
        type: fc.constantFrom(...ACCOUNT_TYPE_IDS),
        name,
        openingCents: cents,
        annualReturn: fc.option(rate(RETURN_LIMITS), { nil: null }),
        annualFee: fc.option(rate(FEE_LIMITS), { nil: null }),
        balanceMonth: maybeMonth,
        saving: fc.option(anyContribution, { nil: null }),
      }),
      { maxLength: 4 },
    ),
    incomes: fc.array(anyIncome, { maxLength: 3 }),
    expenses: fc.array(anyExpense, { maxLength: 3 }),
    cashToKeep: sourced(cents),
    leftover: fc.constantFrom('not chosen', 'cash', 'account'),
    loans: fc.array(
      fc.record({
        kind: fc.constantFrom('mortgage' as const, 'auto' as const, 'student' as const, 'creditCard' as const),
        name,
        balanceCents: cents,
        annualRate: rate(LOAN_RATE_LIMITS),
        paymentCents: cents,
        balanceMonth: maybeMonth,
      }),
      { maxLength: 2 },
    ),
    properties: fc.array(
      fc.record({
        kind: fc.constantFrom('home' as const, 'otherRealEstate' as const, 'vehicle' as const, 'other' as const),
        name,
        valueCents: cents,
        change: fc.oneof(
          fc.constantFrom({ kind: 'inflation' as const }, { kind: 'none' as const }),
          custom(VALUE_CHANGE_LIMITS),
        ),
        balanceMonth: maybeMonth,
      }),
      { maxLength: 2 },
    ),
    investmentReturn: sourced(rate(RETURN_LIMITS)),
    inflation: sourced(rate(GROWTH_LIMITS)),
    salaryGrowth: sourced(planGrowth),
    investmentFee: sourced(rate(FEE_LIMITS)),
  })
  .map((made) => {
    const cashAccount = account('cash', 'cash', 0)
    const others = numbered('account', made.accounts)
    const base = plan(240)
    return plan(240, {
      revision: made.revision,
      accounts: [
        cashAccount,
        ...others.map((made) =>
          account(made.id, made.type, 0, {
            name: made.name,
            openingCents: made.openingCents,
            annualReturn: made.annualReturn,
            annualFee: made.annualFee,
            balanceMonth: made.balanceMonth,
          }),
        ),
      ],
      incomes: numbered('income', made.incomes).map((item) => ({ ...item, ownerId: ME })),
      expenses: numbered('expense', made.expenses),
      cashToKeep: made.cashToKeep,
      contributions: others.flatMap(({ id, saving }) =>
        saving ? [{ ...saving, id: `saving-${id}`, accountId: id }] : [],
      ),
      leftover:
        made.leftover === 'not chosen'
          ? null
          : made.leftover === 'cash' || others.length === 0
            ? { to: 'cash' }
            : { to: 'account', accountId: others[0]!.id },
      loans: numbered('loan', made.loans).map((item) => ({ ...item, ownerId: ME })),
      properties: numbered('property', made.properties).map((item) => ({ ...item, ownerId: ME })),
      assumptions: {
        ...base.assumptions,
        investmentReturn: made.investmentReturn,
        inflation: made.inflation,
        salaryGrowth: made.salaryGrowth,
        investmentFee: made.investmentFee,
      },
    })
  })

/** As many of everything as a plan may hold, with names that take the most space people are likely to type. */
function largestPlan(): PlanDoc {
  const id = (prefix: string, index: number) => `${prefix}-0000-0000-0000-${String(index).padStart(12, '0')}`
  const long = '€'.repeat(NAME_LIMIT)
  const many = <T>(length: number, item: (index: number) => T) => Array.from({ length }, (_, index) => item(index))
  const accounts = many(LIST_LIMITS.accounts, (index) =>
    account(id('acct', index), index === 0 ? 'cash' : 'brokerage', MAX_CENTS / 100, {
      name: long,
      annualReturn: 0.123456789012345,
      annualFee: 0.0123456789012345,
      balanceMonth: '2027-01',
    }),
  )
  const dates = { start: { at: 'age', memberId: ME, age: 100 }, end: { at: 'age', memberId: ME, age: 110 } } as const
  return plan(600, {
    accounts,
    incomes: many(LIST_LIMITS.incomes, (index) =>
      income({ ...dates, id: id('incm', index), name: long, growth: { kind: 'custom', rate: 0.0123456789012345 } }),
    ),
    expenses: many(LIST_LIMITS.expenses, (index) =>
      expense({ ...dates, id: id('expn', index), name: long, category: 'Charitable giving' }),
    ),
    contributions: many(LIST_LIMITS.accounts - 1, (index) => ({
      id: id('save', index),
      accountId: id('acct', index + 1),
      from: 'paycheck' as const,
      incomeId: id('incm', 0),
      amount: {
        kind: 'amount' as const,
        cents: MAX_CENTS,
        frequency: 'biweekly' as const,
        growth: { kind: 'custom' as const, rate: 0.0123456789012345 },
      },
      match: { rate: 0.123456789012345, upToShare: 0.0123456789012345 },
    })),
    loans: many(LIST_LIMITS.loans, (index) => ({
      id: id('loan', index),
      ownerId: ME,
      kind: 'creditCard' as const,
      name: long,
      balanceCents: MAX_CENTS,
      annualRate: 0.123456789012345,
      paymentCents: MAX_CENTS,
      balanceMonth: '2027-01',
    })),
    properties: many(LIST_LIMITS.properties, (index) => ({
      id: id('prop', index),
      ownerId: ME,
      kind: 'otherRealEstate' as const,
      name: long,
      valueCents: MAX_CENTS,
      change: { kind: 'custom' as const, rate: 0.123456789012345 },
      balanceMonth: '2027-01',
    })),
    cashToKeep: entered(MAX_CENTS),
  })
}

describe('what is saved to a file comes back the same', () => {
  it('reads back a full backup of several plans, their earlier versions and the settings', () => {
    const plans = [fullPlan({ id: 'a' }), fullPlan({ id: 'b', revision: 7 }), plan(12, { id: 'c' })]
    const versions = [
      version('2026-12-01T09:30:00.000Z', 'restart'),
      version('2026-11-01T09:30:00.000Z', 'restore', plan(12)),
    ]

    expect(read(encodeBackup(content({ plans, versions })))).toStrictEqual({
      kind: 'full',
      exportedAt: EXPORTED_AT,
      plans,
      versions,
      settings: SETTINGS,
      older: false,
    })
  })

  it('leaves the earlier versions and settings out of a single-plan file', () => {
    const text = encodeBackup(content({ kind: 'plan' }))

    expect(Object.keys(JSON.parse(text) as object)).toEqual([
      'format',
      'formatVersion',
      'kind',
      'exportedAt',
      'appVersion',
      'engineVersion',
      'plans',
    ])
    expect(read(text)).toStrictEqual({
      kind: 'plan',
      exportedAt: EXPORTED_AT,
      plans: [fullPlan()],
      versions: [],
      settings: null,
      older: false,
    })
  })

  it('writes the marker first, then the format number, in text a person can read', () => {
    const text = encodeBackup(content())

    expect(text.startsWith('{\n  "format": "futurelab-backup",\n  "formatVersion": 1,\n  "kind": "full",')).toBe(true)
    expect(Object.keys(JSON.parse(text) as object).slice(-3)).toEqual(['plans', 'versions', 'settings'])
  })

  it('writes records it was given as they are, even ones that cannot be read', () => {
    const stored = { schemaVersion: PLAN_SCHEMA_VERSION + 1, goals: ['made up'] }

    expect(JSON.parse(encodeBackup(content({ plans: [stored], versions: [] })))).toMatchObject({ plans: [stored] })
  })

  it('gives back the same plan for any plan the format accepts', async () => {
    await fc.assert(
      fc.property(anyPlan, fc.constantFrom(...VERSION_REASONS), (made, reason) => {
        const versions = [version(EXPORTED_AT, reason, made)]
        const backup = read(encodeBackup(content({ plans: [made], versions })))

        expect(backup.plans).toStrictEqual([made])
        expect(backup.versions).toStrictEqual(versions)
      }),
      { numRuns: 200 },
    )
  })

  it('upgrades a plan of the first format as it is read, and says the backup is older', () => {
    const backup = read(encodeBackup(content({ plans: [fixture], versions: [] })))

    expect(backup.older).toBe(true)
    expect(backup.plans[0]).toMatchObject({ id: fixture.id, schemaVersion: PLAN_SCHEMA_VERSION, loans: [] })
  })

  it('upgrades an earlier version too, without calling the backup older for it', () => {
    const versions = [{ savedAt: EXPORTED_AT, reason: 'restore', plan: fixture }]
    const backup = read(encodeBackup(content({ versions })))

    expect(backup.older).toBe(false)
    expect(backup.versions[0]!.plan.schemaVersion).toBe(PLAN_SCHEMA_VERSION)
  })

  it('has room for the largest plan and every earlier version of it', () => {
    const largest = largestPlan()
    const versions = Array.from({ length: MAX_VERSIONS }, () => version(EXPORTED_AT, 'startOver', largest))
    const text = encodeBackup(content({ plans: [largest], versions }))

    expect(BACKUP_LIMIT_BYTES).toBe(10 * 1024 * 1024)
    expect(new TextEncoder().encode(text).length).toBeLessThan(BACKUP_LIMIT_BYTES)
    expect(read(text).versions).toHaveLength(MAX_VERSIONS)
  })
})

const REASONS = ['notBackup', 'damaged', 'newer', 'noPlan']

const reason = (text: string) => {
  const result = readBackup(text)
  return result.ok ? 'accepted' : result.reason
}

type Json = Record<string, unknown>

/** A valid backup as an object, changed by `change` and written out again. */
function changed(change: (file: Json) => void, base: Partial<Content> = {}): string {
  const file = JSON.parse(encodeBackup(content(base))) as Json
  change(file)
  return JSON.stringify(file, null, 2)
}

const firstPlan = (file: Json) => (file.plans as Json[])[0]!
const firstVersion = (file: Json) => (file.versions as Json[])[0]!

/** Every object in a value, however deep, the value itself first. */
function objects(value: unknown): Json[] {
  if (typeof value !== 'object' || value === null) return []
  const inside = Object.values(value).flatMap(objects)
  return Array.isArray(value) ? inside : [value as Json, ...inside]
}

/** The valid backup once for every object in it, each with one key added to that object. */
function withKeyAdded(key: string): string[] {
  const text = encodeBackup(content())
  return objects(JSON.parse(text)).map((_, index) => {
    const file = JSON.parse(text) as Json
    Object.defineProperty(objects(file)[index], key, { value: { polluted: true }, enumerable: true })
    return JSON.stringify(file, null, 2)
  })
}

describe('a file that is not a sound backup is refused', () => {
  it('is damaged when cut off at any point, and no backup when too little is left to tell', () => {
    const text = encodeBackup(content())
    const marker = '"futurelab-backup"'
    const shown = text.indexOf(marker) + marker.length

    expect(text.length).toBeGreaterThan(1_000)
    for (let length = 0; length < text.length; length += 1) {
      expect(reason(text.slice(0, length)), `cut to ${length}`).toBe(length < shown ? 'notBackup' : 'damaged')
    }
  })

  it('is damaged when cut off and put on one line', () => {
    expect(reason(' \n\t{"format":"futurelab-backup","formatVersion":1,"ki')).toBe('damaged')
  })

  it.each([
    ['nothing', ''],
    ['white space', '  \n '],
    ['plain words', 'a list of things to do'],
    ['an empty list', '[]'],
    ['null', 'null'],
    ['a number', '42'],
    ['a text', '"futurelab-backup"'],
    ['an empty object', '{}'],
    ['another app’s file', '{"format":"otherapp-backup","formatVersion":1,"plans":[]}'],
    ['a cut-off file of another app', '{"format":"otherapp-backup","plans":['],
    ['a backup inside a list', `[${encodeBackup(content())}]`],
    ['a plan on its own', JSON.stringify(fullPlan())],
  ])('is no backup when it is %s', (_, text) => {
    expect(reason(text)).toBe('notBackup')
  })

  it.each([
    ['unknown content', '{"format":"futurelab-backup","formatVersion":2,"sections":{}}'],
    ['a plan that fits', changed((file) => (firstPlan(file).schemaVersion = PLAN_SCHEMA_VERSION + 1))],
    [
      'a plan that no longer fits',
      changed((file) => Object.assign(firstPlan(file), { schemaVersion: PLAN_SCHEMA_VERSION + 1, goals: [] })),
    ],
    [
      'an earlier version that fits',
      changed((file) => ((firstVersion(file).plan as Json).schemaVersion = PLAN_SCHEMA_VERSION + 1)),
    ],
    [
      'an earlier version that no longer fits',
      changed((file) => (firstVersion(file).plan = { schemaVersion: PLAN_SCHEMA_VERSION + 1 })),
    ],
    [
      'a newer plan among things this app does not know',
      changed((file) => {
        file.goals = []
        file.settings = { colour: 'blue' }
        firstPlan(file).schemaVersion = PLAN_SCHEMA_VERSION + 1
      }),
    ],
    [
      'a newer plan after a damaged one',
      changed((file) => (file.plans = [{}, { schemaVersion: PLAN_SCHEMA_VERSION + 1 }])),
    ],
  ])('is newer when it holds %s', (_, text) => {
    expect(reason(text)).toBe('newer')
  })

  it.each([
    ['an unknown key at the top', changed((file) => (file.notes = 'made up'))],
    ['an unknown key in the settings', changed((file) => ((file.settings as Json).currency = 'USD'))],
    ['an unknown key in a plan', changed((file) => (firstPlan(file).notes = 'made up'))],
    ['an unknown key in an earlier version', changed((file) => (firstVersion(file).note = 'made up'))],
    ['a format number that is text', changed((file) => (file.formatVersion = '2'))],
    ['a format number that is not whole', changed((file) => (file.formatVersion = 1.5))],
    ['a format number of zero', changed((file) => (file.formatVersion = 0))],
    ['an unknown kind', changed((file) => (file.kind = 'everything'))],
    ['versions in a single-plan file', changed((file) => (file.versions = []), { kind: 'plan' })],
    ['settings in a single-plan file', changed((file) => (file.settings = SETTINGS), { kind: 'plan' })],
    ['an unknown theme', changed((file) => ((file.settings as Json).theme = 'sepia'))],
    ['an export time that is not one', changed((file) => (file.exportedAt = 'yesterday'))],
    ['plans that are not a list', changed((file) => (file.plans = {}))],
    ['a plan that is not one', changed((file) => (file.plans = [null]))],
    ['a plan without a format number', changed((file) => delete firstPlan(file).schemaVersion)],
    ['a damaged plan after a sound one', changed((file) => (file.plans as unknown[]).push({ schemaVersion: 1 }))],
    ['two plans with one id', encodeBackup(content({ plans: [fullPlan(), fullPlan({ revision: 2 })] }))],
  ])('is damaged when it has %s', (_, text) => {
    expect(reason(text)).toBe('damaged')
  })

  it.each([
    ['at the top', (file: Json) => file, ['formatVersion', 'kind', 'exportedAt', 'appVersion', 'engineVersion']],
    ['of the lists', (file: Json) => file, ['plans', 'versions', 'settings']],
    ['in the settings', (file: Json) => file.settings as Json, ['theme', 'dollarMode']],
    ['in an earlier version', firstVersion, ['savedAt', 'reason', 'plan']],
    ['in a plan', firstPlan, ['id', 'accounts', 'leftover', 'changedAt']],
  ])('is damaged when a key is missing %s', (_, holder, keys) => {
    for (const key of keys) {
      expect(reason(changed((file) => delete holder(file)[key])), key).toBe('damaged')
    }
  })

  it('is damaged when a list is over its limit', () => {
    const many = (length: number) => Array.from({ length }, () => 0)

    for (const list of Object.keys(LIST_LIMITS) as (keyof typeof LIST_LIMITS)[]) {
      const text = changed((file) => (firstPlan(file)[list] = many(LIST_LIMITS[list] + 1)))

      expect(reason(text), list).toBe('damaged')
    }
    expect(reason(changed((file) => (firstPlan(file).contributions = many(100_000))))).toBe('damaged')
    const versions = Array.from({ length: MAX_VERSIONS + 1 }, () => version(EXPORTED_AT, 'restore'))
    expect(reason(encodeBackup(content({ versions })))).toBe('damaged')
  })

  it.each([
    ['a full backup', 'full' as const],
    ['a single-plan file', 'plan' as const],
  ])('holds no plan when %s has an empty list', (_, kind) => {
    expect(reason(encodeBackup(content({ kind, plans: [] })))).toBe('noPlan')
  })

  it.each(['__proto__', 'constructor', 'prototype'])('is damaged by a key named %s, wherever it is', (key) => {
    const before = Object.getOwnPropertyNames(Object.prototype)
    const texts = withKeyAdded(key)

    expect(texts.length).toBeGreaterThan(30)
    for (const text of texts) {
      expect(text).toContain(`"${key}"`)
      expect(reason(text), text).toBe('damaged')
    }
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before)
    expect(({} as Json).polluted).toBeUndefined()
  })

  it.each([
    ['an amount too large to be one', '1e999'],
    ['an amount too far below zero', '-1e999'],
    ['an amount past the exact range', '9007199254740993'],
    ['an amount over the largest one', String(MAX_CENTS + 1)],
    ['a negative balance', '-1'],
    ['a fraction of a cent', '1234500.5'],
  ])('is damaged by %s', (_, amount) => {
    const text = encodeBackup(content())
    const balance = '"openingCents": 1234500'
    expect(text).toContain(balance)

    expect(reason(text.replace(balance, `"openingCents": ${amount}`))).toBe('damaged')
  })

  // Growing 300 amounts over eight thousand years blocked the preview for half a minute.
  it.each(['0000-01', '1899-12', '2200-01', '9999-12'])('is damaged by a date in %s', (month) => {
    const text = encodeBackup(content())
    expect(text).toContain('"2030-06"')

    expect(reason(text.replace('"2030-06"', `"${month}"`))).toBe('damaged')
    expect(read(text.replace('"2030-06"', '"2199-12"')).plans).toHaveLength(1)
  })

  it('takes a name that holds markup, and gives back the same text', () => {
    const markup = '<img src=x onerror="alert(1)"> & <b>'
    const accounts = [account('cash', 'checking', 0, { name: markup })]
    const made = plan(12, { accounts })

    expect(read(encodeBackup(content({ plans: [made] }))).plans[0]!.accounts[0]!.name).toBe(markup)
  })

  it.each([
    ['an unknown reason', { reason: 'tidying' }],
    ['a date that is a word', { savedAt: 'yesterday' }],
    ['a day that no month has', { savedAt: '2027-02-30T00:00:00.000Z' }],
    ['a number for a date', { savedAt: 1_800_000_000_000 }],
  ])('is damaged when an earlier version has %s', (_, wrong) => {
    expect(reason(changed((file) => Object.assign(firstVersion(file), wrong)))).toBe('damaged')
  })

  it('never throws, whatever the text', async () => {
    const start = '{"format":"futurelab-backup",'
    const text = fc.oneof(
      fc.string({ unit: 'binary' }),
      fc.json(),
      fc.json().map((value) => `${start}"formatVersion":1,"plans":${value}}`),
      fc.json().map((value) => `${start}"formatVersion":1,"kind":"full","versions":${value}}`),
      fc.string().map((value) => start + value),
    )

    await fc.assert(
      fc.property(text, (value) => {
        expect(['accepted', ...REASONS]).toContain(reason(value))
      }),
      { numRuns: 500 },
    )
    expect(reason('['.repeat(200_000))).toBe('notBackup')
    expect(reason(`${start}"plans":${'['.repeat(200_000)}${']'.repeat(200_000)}}`)).toBe('damaged')
  })

  it('never throws for a backup changed at random', async () => {
    const text = encodeBackup(content())

    await fc.assert(
      fc.property(fc.nat(text.length), fc.nat(20), fc.string({ unit: 'binary', maxLength: 8 }), (at, cut, put) => {
        expect(['accepted', ...REASONS]).toContain(reason(text.slice(0, at) + put + text.slice(at + cut)))
      }),
      { numRuns: 1_000 },
    )
  })

  it('never throws for a backup with any one value swapped for another', () => {
    const text = encodeBackup(content())
    const others = [null, true, 0, -1, 1e308, '', 'toString', '__proto__', [], [null], {}]
    const keys = objects(JSON.parse(text)).map((item) => Object.keys(item))

    keys.forEach((own, index) => {
      for (const key of own) {
        for (const other of others) {
          const file = JSON.parse(text) as Json
          Object.defineProperty(objects(file)[index], key, { value: other, enumerable: true })

          expect(['accepted', ...REASONS]).toContain(reason(JSON.stringify(file)))
        }
      }
    })
  })
})
