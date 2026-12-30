import { describe, expect, it } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { chartView } from '@/features/firelab/services/chartView'
import { leftOverView, tableView, verdictView } from '@/features/firelab/services/resultsView'
import type { DollarMode } from '@/engines/projection/summary'
import { account, entered, expense, from, income, monthlyExpense, plan, project, starter } from './plans'

const view = (input: PlanDoc, mode: DollarMode = 'today') => verdictView(input, project(input), mode)

// Born January 1960 and retiring at 67, as every starter plan here is.
const short = starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })
const lasting = starter({ cashCents: 10_000_000, investmentCents: 50_000_000, yearlySpendingCents: 2_400_000 })

describe('the verdict', () => {
  it("says when money runs short and by how much, in today's dollars", () => {
    expect(view(short)).toEqual({
      kind: 'shortfall',
      sentence: 'Money runs short in December 2028 (age\u00a068), $313,000 in total.',
      support: 'Spending that is not covered is recorded, never borrowed.',
      compact: 'Short from December 2028 (age\u00a068) · Before tax',
    })
  })

  it('does not call a cent lost in splitting yearly pay into months running short', () => {
    const even = plan(24, {
      incomes: [income({ amountCents: 5_000_000 })],
      expenses: [expense({ amountCents: 416_667 })],
    })
    const projection = project(even)

    expect(projection.shortfalls.length).toBeGreaterThan(0)
    expect(view(even).kind).toBe('lasts')
    const { hasShortfall, years } = tableView(projection, 'future')
    expect(hasShortfall).toBe(false)
    expect(years.flatMap((year) => [year, ...year.months]).every((row) => row.shortfall === null)).toBe(true)
    expect(chartView(even, projection, 'future', '')!.shortfallIndex).toBeNull()
  })

  it.each([
    [49, 'lasts'],
    [50, 'shortfall'],
  ])('shows a month that is short by %i cents as "%s"', (cents, kind) => {
    expect(view(plan(1, { expenses: [expense({ amountCents: cents })] })).kind).toBe(kind)
  })

  it('gives the shortfall total in future dollars', () => {
    expect(view(short, 'future').sentence).toBe('Money runs short in December 2028 (age\u00a068), $460,000 in total.')
  })

  it("says that money lasts and what would be left, in today's dollars", () => {
    expect(view(lasting)).toEqual({
      kind: 'lasts',
      sentence: 'Your money lasts until age\u00a095.',
      support: 'About $392,000 would be left at age\u00a095.',
      compact: 'Lasts until age\u00a095 · Before tax',
    })
  })

  it('gives what would be left in future dollars', () => {
    expect(view(lasting, 'future').support).toBe('About $783,000 would be left at age\u00a095.')
  })

  it('says that nothing draws the money down when no spending is entered', () => {
    expect(view(starter({ cashCents: 1_200_000 }))).toEqual({
      kind: 'lasts',
      sentence: 'Your money lasts until age\u00a095.',
      support: 'No spending is entered, so nothing draws your money down.',
      compact: 'Lasts until age\u00a095 · Before tax',
    })
  })

  const nothing = {
    kind: 'empty',
    sentence: 'Nothing to project yet.',
    support: 'Add a balance, income or spending.',
    compact: 'Nothing to project yet',
  }

  it.each([
    ['there is nothing but two empty accounts', starter({})],
    [
      'every entry is zero',
      plan(12, { incomes: [income({ amountCents: 0 })], expenses: [expense({ amountCents: 0 })] }),
    ],
  ])('has nothing to project when %s', (_, input) => {
    expect(view(input)).toEqual(nothing)
  })

  it.each([
    ['an income', plan(12, { incomes: [income()] })],
    [
      'a balance in a second account',
      plan(12, { accounts: [account('cash', 'cash', 0), account('a', 'investment', 5)] }),
    ],
  ])('has something to project with only %s', (_, input) => {
    expect(view(input).kind).toBe('lasts')
  })

  it.each([
    [999, 'About $987 would be left at age\u00a095.'],
    [1_234, 'About $1,220 would be left at age\u00a095.'],
  ])('keeps small amounts whole and rounds larger ones to three figures, with %i dollars', (dollars, support) => {
    const input = plan(12, { accounts: [account('cash', 'cash', dollars)], expenses: [monthlyExpense(1)] })

    expect(view(input).support).toBe(support)
  })

  it('gives a total under $1,000 in whole dollars', () => {
    // $10 a year for the 28 years from 67 to 95.
    expect(view(starter({ yearlySpendingCents: 1_000 })).sentence).toBe(
      'Money runs short in January 2027 (age\u00a067), $280 in total.',
    )
  })
})

// Born January 1992, retiring at 60 and spending less than is earned until then.
const saver = starter({
  birthMonth: '1992-01',
  retirementAge: 60,
  cashCents: 2_000_000,
  investmentCents: 10_000_000,
  yearlyIncomeCents: 6_000_000,
  yearlySpendingCents: 3_600_000,
})

describe('the verdict while saving', () => {
  it.each([
    ['today', '$459,000'],
    ['future', '$1,730,000'],
  ] as const)("gives the shortfall total in %s's dollars", (mode, total) => {
    expect(view(saver, mode).sentence).toContain(`, ${total} in total.`)
  })
})

const leftOver = (input: PlanDoc, mode: DollarMode = 'today') => leftOverView(input, project(input), mode)

const kept = (amount: string, year: number) =>
  `Income you do not spend stays in cash and is not invested: ${amount} in ${year}, the first full year with money left over.`
const ZERO = 'Cash earns 0% unless you change it.'

describe('the left-over note', () => {
  it("says what was left over in today's dollars", () => {
    expect(leftOver(saver)).toEqual([kept('$24,000', 2027), ZERO])
  })

  it('says what was left over in future dollars', () => {
    expect(leftOver(saver, 'future').join(' ')).toContain('$24,274 in 2027')
  })

  it('passes over a first year that is not full', () => {
    expect(leftOver({ ...saver, startMonth: '2027-03' }, 'future')[0]).toContain(' in 2028, ')
  })

  it('passes over a year in which all income was spent', () => {
    const input = plan(36, {
      incomes: [income({ frequency: 'monthly', amountCents: 100_000 })],
      expenses: [monthlyExpense(1_000), expense({ id: 'first-year', end: from('2028-01') })],
    })
    const later = plan(36, {
      incomes: [income({ frequency: 'monthly', amountCents: 200_000 })],
      expenses: [monthlyExpense(1_000), expense({ id: 'first-year', end: from('2028-01') })],
    })

    expect(leftOver(input)).toEqual(['No income is left over in any full year.'])
    expect(leftOver(later)[0]).toBe(kept('$12,000', 2028))
  })

  it.each([
    ['there is no income', starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })],
    ['the plan never has a full year', plan(11, { incomes: [income()] })],
  ])('says that nothing is left over when %s', (_, input) => {
    expect(leftOver(input)).toEqual(['No income is left over in any full year.'])
    expect(leftOver(input, 'future')).toEqual(['No income is left over in any full year.'])
  })

  const earning = { incomes: [income({ frequency: 'monthly', amountCents: 100_000 })] }
  // As a starter plan has it, where the test plans above count every rate as entered.
  const cashAtDefault = { ...plan(1).assumptions, cashReturn: { value: 0, source: 'default' as const } }

  it('names the account that receives the money when there are several cash accounts', () => {
    const input = plan(12, {
      ...earning,
      assumptions: cashAtDefault,
      accounts: [
        account('savings', 'investment', 0, { name: 'Brokerage' }),
        account('first', 'cash', 0, { name: 'Checking' }),
        account('second', 'cash', 0, { name: 'Rainy day' }),
      ],
    })

    expect(leftOver(input)).toEqual([kept('$12,000', 2027), 'Unspent income goes into Checking.', ZERO])
  })

  it('does not say that cash earns 0% once a cash return is entered', () => {
    const input = plan(12, { ...earning, assumptions: { ...plan(1).assumptions, cashReturn: entered(0) } })
    const byDefault = plan(12, { ...earning, assumptions: cashAtDefault })

    expect(leftOver(input)).toEqual([kept('$12,000', 2027)])
    expect(leftOver(byDefault)).toContain(ZERO)
  })

  it('does not say that cash earns 0% when the receiving account has its own return', () => {
    const input = plan(12, {
      ...earning,
      accounts: [account('cash', 'cash', 0, { annualReturn: 0.02 })],
      assumptions: cashAtDefault,
    })

    expect(leftOver(input)).toEqual([kept('$12,000', 2027)])
  })
})

const table = (input: PlanDoc, mode: DollarMode = 'today') => tableView(project(input), mode)

describe('the year and month table', () => {
  it('gives the first year in future dollars', () => {
    expect(table(saver, 'future').years[0]).toMatchObject({
      key: '2027',
      label: '2027',
      detail: 'age\u00a035',
      income: '$60,684',
      spending: '$36,411',
      // Rounded from the unrounded difference, so not the difference of the two figures before it.
      leftOver: '$24,274',
      shortfall: null,
      growth: '$6,000',
      cash: '$44,274',
      investments: '$106,000',
      netWorth: '$150,274',
    })
  })

  it("gives the first year in today's dollars", () => {
    expect(table(saver).years[0]).toMatchObject({
      income: '$60,000',
      spending: '$36,000',
      leftOver: '$24,000',
      growth: '$5,920',
      cash: '$43,194',
      investments: '$103,415',
      netWorth: '$146,609',
    })
  })

  it('gives each month of a year', () => {
    const { months } = table(saver, 'future').years[0]!

    expect(months).toHaveLength(12)
    expect(months[0]).toMatchObject({
      key: '2027-01',
      label: 'Jan 2027',
      detail: null,
      income: '$5,000',
      spending: '$3,000',
      cash: '$22,000',
      investments: '$100,487',
    })
    expect(months.at(-1)!.label).toBe('Dec 2027')
  })

  it('names the months of a first and a last year that are not full', () => {
    const { years } = table({ ...starter({ birthMonth: '1960-06' }), startMonth: '2027-03' })

    expect(years[0]!.label).toBe('2027 · Mar–Dec (10 months)')
    expect(years.at(-1)!.label).toBe('2055 · Jan–May (5 months)')
    expect(years.at(-1)!.detail).toBe('age\u00a094')
  })

  it('says "1 month" for a single one', () => {
    const { years } = table(starter({ birthMonth: '1960-02' }))

    expect(years.at(-1)!.label).toBe('2055 · Jan (1 month)')
    expect(years.at(-1)!.months).toHaveLength(1)
  })

  it('has a row for every year of a plan longer than 80 years', () => {
    const young = starter({ birthMonth: '2010-01' })
    const long = { ...young, members: [{ ...young.members[0]!, endAge: entered(120) }] }

    const { years } = table(long)

    expect(years).toHaveLength(103)
    expect(years.map((year) => year.key).at(-1)).toBe('2129')
  })

  it('has one row for a plan of a few months', () => {
    expect(table(plan(1, { accounts: [account('cash', 'cash', 5)] })).years).toHaveLength(1)
  })

  it('gives a shortfall only where there is one, and no figure where none', () => {
    const { hasShortfall, years } = table(short)

    expect(hasShortfall).toBe(true)
    // $24,000 lasts two years of $12,000, in today's dollars a little less.
    expect(years[0]!.shortfall).toBeNull()
    expect(years.at(-1)!.shortfall).toBe('$12,000')
    expect(table(saver).hasShortfall).toBe(true)
    expect(table(lasting).hasShortfall).toBe(false)
  })

  it('shows a negative amount with a minus sign, and never a negative zero', () => {
    const { years } = table(short)

    expect(years[0]!.leftOver).toBe('-$12,000')
    expect(years[0]!.income).toBe('$0')
    expect(years.flatMap((year) => [year, ...year.months]).flatMap((row) => Object.values(row))).not.toContain('-$0')
  })

  it('is headed with the kind of dollars, before tax, and says why figures may not add up', () => {
    const rounded = 'Rounded to the nearest dollar, so a row can differ by $1.'

    expect(table(saver).heading).toBe("Year by year, before tax, in today's dollars")
    expect(table(saver).captions).toEqual([
      rounded,
      "Rows don't add up exactly, because inflation lowers the value of balances. Future dollars add up.",
    ])
    expect(table(saver, 'future').heading).toBe('Year by year, before tax, in future dollars')
    expect(table(saver, 'future').captions).toEqual([rounded])
  })
})
