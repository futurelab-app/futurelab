import { describe, expect, it } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { chartView } from '@/features/firelab/services/chartView'
import { tableView, verdictView } from '@/features/firelab/services/resultsView'
import type { DollarMode } from '@/engines/projection/summary'
import { account, entered, expense, income, loan, monthlyExpense, plan, project, property, starter } from './plans'

const view = (input: PlanDoc, mode: DollarMode = 'today') => verdictView(input, project(input), mode)

// Born January 1960 and retiring at 67, as every starter plan here is.
const short = starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })
const lasting = starter({ cashCents: 10_000_000, investmentCents: 50_000_000, yearlySpendingCents: 2_400_000 })

type Held = Partial<PlanDoc> & { school?: boolean }

describe('the verdict', () => {
  it("says when money runs short and by how much, in today's dollars", () => {
    expect(view(short)).toEqual({
      kind: 'shortfall',
      sentence: 'Money runs short in December 2028 (age\u00a068), $313,000 in total.',
      support: 'Spending that is not covered is recorded, never borrowed.',
      compact: 'Short from December 2028 (age\u00a068) · Before tax',
    })
  })

  it('names loan payments when one is not covered', () => {
    const owing = plan(24, { loans: [loan({ balanceCents: 1_000_000, annualRate: 0, paymentCents: 50_000 })] })

    expect(view(owing)).toMatchObject({
      kind: 'shortfall',
      support: 'Spending and loan payments that are not covered are recorded, never borrowed.',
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
    const { shows, years } = tableView(projection, 'future')
    expect(shows.shortfall).toBe(false)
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
      support: 'About $392,000 in cash and investments would be left at age\u00a095.',
      compact: 'Lasts until age\u00a095 · Before tax',
    })
  })

  it('gives what would be left in future dollars', () => {
    expect(view(lasting, 'future').support).toBe('About $783,000 in cash and investments would be left at age\u00a095.')
  })

  it('counts cash and investments only, and says that 529 savings are not in the figure', () => {
    const input = plan(1, {
      accounts: [account('cash', 'cash', 1_000), account('school', 'plan529', 5_000)],
      expenses: [expense({ amountCents: 1 })],
    })

    expect(view(input).support).toBe(
      'About $1,000 in cash and investments would be left at age\u00a095. 529 savings are not in this figure.',
    )
    expect(tableView(project(input), 'today').years[0]!.netWorth).toBe('$6,000')
  })

  it('says that nothing draws the money down when no spending is entered', () => {
    expect(view(starter({ cashCents: 1_200_000 }))).toEqual({
      kind: 'lasts',
      sentence: 'Your money lasts until age\u00a095.',
      support: 'No spending is entered, so nothing draws your money down.',
      compact: 'Lasts until age\u00a095 · Before tax',
    })
  })

  const school = account('school', 'plan529', 5_000)
  const home = property()
  // Paid off from cash in its one month.
  const debt = loan({ balanceCents: 100, annualRate: 0, paymentCents: 100 })

  it.each([
    ['Property is', { properties: [home] }],
    ['Debts are', { loans: [debt] }],
    ['529 savings are', { school: true }],
    ['Property and debts are', { properties: [home], loans: [debt] }],
    ['Property and 529 savings are', { properties: [home], school: true }],
    ['Debts and 529 savings are', { loans: [debt], school: true }],
    ['Property, debts and 529 savings are', { properties: [home], loans: [debt], school: true }],
  ])('names what the figure leaves out: "%s not in this figure."', (said, { school: saves, ...held }: Held) => {
    const input = plan(1, {
      accounts: [account('cash', 'cash', 1_000), ...(saves ? [school] : [])],
      expenses: [expense({ amountCents: 100 })],
      ...held,
    })

    expect(view(input).support).toMatch(new RegExp(`at age\\u00a095\\. ${said} not in this figure\\.$`))
  })

  it('leaves property and debts out of the amount', () => {
    const input = plan(12, {
      accounts: [account('cash', 'cash', 1_000), account('work', '401k', 50_000)],
      properties: [property()],
      loans: [loan({ balanceCents: 2_000_000, annualRate: 0, paymentCents: 10_000 })],
    })

    // $51,000 less twelve payments of $100.
    expect(view(input).support).toBe(
      'About $49,800 in cash and investments would be left at age\u00a095. Property and debts are not in this figure.',
    )
  })

  it.each([
    ['only a home', { properties: [property()] }, 'lasts'],
    ['only a loan', { loans: [loan()] }, 'shortfall'],
    [
      'a home and a loan that are both zero',
      { properties: [property({ valueCents: 0 })], loans: [loan({ balanceCents: 0 })] },
      'empty',
    ],
  ])('with %s, is "%s"', (_, held, kind) => {
    expect(view(plan(12, held)).kind).toBe(kind)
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
    [999, 'About $987 in cash and investments would be left at age\u00a095.'],
    [1_234, 'About $1,220 in cash and investments would be left at age\u00a095.'],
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
    const { shows, years } = table(short)

    expect(shows.shortfall).toBe(true)
    // $24,000 lasts two years of $12,000, in today's dollars a little less.
    expect(years[0]!.shortfall).toBeNull()
    expect(years.at(-1)!.shortfall).toBe('$12,000')
    expect(table(saver).shows.shortfall).toBe(true)
    expect(table(lasting).shows.shortfall).toBe(false)
  })

  it('shows a negative amount with a minus sign, and never a negative zero', () => {
    const { years } = table(short)

    expect(years[0]!.leftOver).toBe('-$12,000')
    expect(years[0]!.income).toBe('$0')
    expect(years.flatMap((year) => [year, ...year.months]).flatMap((row) => Object.values(row))).not.toContain('-$0')
  })

  it('is headed with the kind of dollars, before tax, and says why figures may not add up', () => {
    const rounded = 'Rounded to the nearest dollar, so a row can differ by $1.'
    const refill = 'Left over refills cash to the amount you keep before it goes anywhere else.'

    expect(table(saver).heading).toBe("Year by year, before tax, in today's dollars")
    expect(table(saver).captions).toEqual([
      rounded,
      "Rows don't add up exactly, because inflation lowers the value of balances. Future dollars add up.",
      refill,
    ])
    expect(table(saver, 'future').heading).toBe('Year by year, before tax, in future dollars')
    expect(table(saver, 'future').captions).toEqual([rounded, refill])
  })
})

describe('the columns of the table', () => {
  const USUAL = ['netWorth', 'income', 'spending', 'leftOver', 'growth', 'cash', 'investments']
  const columns = (view: ReturnType<typeof tableView>) =>
    Object.entries(view.shows).flatMap(([column, shown]) => (shown ? [column] : []))
  // A $400,000 home, a $20,000 loan paid at $100 a month, $1,000 of cash and a $50,000 401(k).
  const held = plan(36, {
    accounts: [account('cash', 'cash', 1_000), account('work', '401k', 50_000)],
    properties: [property({ change: { kind: 'none' } })],
    loans: [loan({ balanceCents: 2_000_000, annualRate: 0, paymentCents: 10_000 })],
  })
  const dollars = (text: string) => Number(text.replace(/[$,]/g, ''))

  it.each([
    ['cash and an investment account', starter({ cashCents: 100 })],
    ['cash alone', plan(12, { accounts: [account('cash', 'cash', 1)] })],
  ])('are as before with %s', (_, input) => {
    expect(columns(table(input))).toEqual(USUAL)
  })

  it('add loan payments, retirement accounts, property and what is owed, in place of an investment column', () => {
    expect(columns(table(held))).toEqual([
      'netWorth',
      'income',
      'spending',
      'loanPayments',
      'leftOver',
      'growth',
      'cash',
      'retirement',
      'property',
      'owed',
    ])
    expect(table(held, 'future').years[0]).toMatchObject({
      loanPayments: '$1,200',
      retirement: '$49,800',
      property: '$400,000',
      owed: '$18,800',
      netWorth: '$431,000',
    })
  })

  it('keep investments apart from retirement accounts when the plan has both', () => {
    const input = plan(12, {
      accounts: [account('cash', 'cash', 1), account('a', 'brokerage', 20), account('work', '401k', 300)],
    })
    const view = table(input)

    expect(columns(view)).toEqual([...USUAL, 'retirement'])
    expect(view.years[0]).toMatchObject({ investments: '$20', retirement: '$300' })
  })

  it('have assets less what is owed equal to net worth in every row', () => {
    const rows = table(held, 'future').years.flatMap((year) => [year, ...year.months])

    expect(rows).toHaveLength(39)
    for (const row of rows) {
      const assets = [row.cash, row.investments, row.retirement, row.property].map(dollars)
      expect(assets.reduce((sum, value) => sum + value, 0) - dollars(row.owed)).toBe(dollars(row.netWorth))
    }
  })

  // The engine's own savings are tested with the engine. Here the figures are put into its result.
  it.each([
    ['saved', { savedCents: 50_000 }, ['saved']],
    ['added by an employer', { savedCents: 50_000, matchCents: 25_000 }, ['saved', 'match']],
  ])('show what was %s once any year has a figure', (_, figures, added) => {
    const projection = project(starter({ cashCents: 100 }))
    Object.assign(projection.months[40]!, figures)
    const view = tableView(projection, 'future')

    expect(columns(view)).toEqual(expect.arrayContaining([...USUAL, ...added]))
    expect(columns(view)).toHaveLength(USUAL.length + added.length)
    expect(view.years[3]).toMatchObject({ saved: '$500' })
    expect(view.captions.includes('Employer money is not part of Left over.')).toBe(added.includes('match'))
  })

  it.each([
    ['a home', { properties: [property()] }],
    ['a loan', { loans: [loan()] }],
  ])('say that changes in value and interest have no column, with %s', (_, has) => {
    const caption = 'Changes in property value and loan interest have no column.'

    expect(table(plan(12, has)).captions.at(-1)).toBe(caption)
    expect(table(plan(12)).captions).not.toContain(caption)
  })
})
