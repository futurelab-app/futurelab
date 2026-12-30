import { describe, expect, it } from 'vitest'
import type { Contribution, PlanDoc } from '@/domain/plan'
import {
  echoLine,
  joinNames,
  rowLines,
  savingsOrderView,
  savingsStoppingWith,
  splitHelpers,
} from '@/features/firelab/services/contributionView'
import { account, contribution, fixed, from, income, percent, plan } from './plans'

// $120,000 a year is $10,000 a month.
const salary = (change: Parameters<typeof income>[0] = {}) => income({ amountCents: 12_000_000, ...change })

const made = (contributions: Contribution[], change: Partial<PlanDoc> = {}) =>
  plan(12, {
    accounts: [account('cash', 'cash', 0), account('a', '401k', 0), account('b', 'brokerage', 0)],
    incomes: [salary()],
    contributions,
    ...change,
  })

const matched = (rate: number, upToShare: number | null = null) => contribution('a', { match: { rate, upToShare } })

const leftover = (amount: Contribution['amount']) => contribution('b', { from: 'leftover', incomeId: null, amount })

describe('the amounts shown while a saving is typed', () => {
  it('gives what you and your employer add in the first month', () => {
    expect(echoLine(made([matched(0.5)]), 'a')).toBe('About $1,000 a month from you and $500 from your employer.')
  })

  it('matches only up to the share of salary that is given', () => {
    expect(echoLine(made([matched(0.5, 0.06)]), 'a')).toBe('About $1,000 a month from you and $300 from your employer.')
  })

  it('names no employer where there is no match', () => {
    expect(echoLine(made([leftover(fixed(6_000, 'yearly'))]), 'b')).toBe('About $500 a month from you.')
    expect(echoLine(made([contribution('a')]), 'a')).toBe('About $1,000 a month from you.')
  })

  it('shows a weekly amount as its average month', () => {
    expect(echoLine(made([leftover(fixed(100, 'weekly'))]), 'b')).toBe('About $433 a month from you.')
  })

  it('shows a set amount from what is left without any salary', () => {
    expect(echoLine(made([leftover(fixed(500))], { incomes: [] }), 'b')).toBe('About $500 a month from you.')
  })

  // The plan starts in January, when this salary pays.
  it('gives no monthly amount for pay that arrives in one month', () => {
    const bonus = made([matched(0.5)], { incomes: [salary({ payMonth: 1 })] })

    expect(echoLine(bonus, 'a')).toBeNull()
    expect(savingsOrderView(bonus)!.payTotal).toBeNull()
  })

  it('says nothing for a salary that starts later, or none', () => {
    const later = made([matched(0.5)], { incomes: [salary({ start: from('2027-06') })] })

    expect(echoLine(later, 'a')).toBeNull()
    expect(echoLine(made([matched(0.5)], { incomes: [] }), 'a')).toBeNull()
    expect(echoLine(made([]), 'a')).toBeNull()
  })
})

describe('what a row says about a saving', () => {
  it('gives a percent of salary, and the match as a part of it', () => {
    expect(rowLines(made([matched(0.5, 0.06)]), 'a')).toEqual(['You add 10% of salary', 'Employer adds 50% of that'])
  })

  it.each([
    ['monthly', 'You add $500 a month'],
    ['yearly', 'You add $500 a year'],
    ['weekly', 'You add $500 every week'],
    ['biweekly', 'You add $500 every two weeks'],
  ] as const)('gives a set %s amount', (frequency, line) => {
    expect(rowLines(made([leftover(fixed(500, frequency))]), 'b')).toEqual([line])
  })

  it('says nothing for an account without a saving', () => {
    expect(rowLines(made([contribution('a', { amount: percent(0.1) })]), 'b')).toEqual([])
  })
})

/** Three accounts through work, each saving from the same salary unless said otherwise. */
const split = (matches: string[], change: (id: string) => Partial<Contribution> = () => ({})) =>
  plan(12, {
    accounts: [
      account('cash', 'cash', 0),
      account('A', '401k', 0),
      account('B', 'roth401k', 0),
      account('C', '403b', 0),
    ],
    incomes: [salary(), salary({ id: 'second', name: 'Second job' }), salary({ id: 'third', name: 'Third job' })],
    // Stored out of the order of the list, which is the order that counts.
    contributions: ['C', 'B', 'A'].map((id) =>
      contribution(id, { match: matches.includes(id) ? { rate: 0.5, upToShare: null } : null, ...change(id) }),
    ),
  })

const lines = (input: PlanDoc) => Object.fromEntries(['A', 'B', 'C'].map((id) => [id, splitHelpers(input, id)]))

describe('one match over several accounts', () => {
  it('tells the account with the only match what else it counts, and the others where they count', () => {
    const counted =
      'Your saving here already counts toward the match on A. Leave blank unless your employer matches this account separately.'

    expect(lines(split(['A']))).toEqual({
      A: ['This match also counts what you save from Salary into B and C. Enter it on one account only.'],
      B: [counted],
      C: [counted],
    })
  })

  it('says whose match counts an account without one, when two accounts have a match', () => {
    const both = ["Each match counts only its own account's saving.", 'Saving in C counts toward the match on A.']

    expect(lines(split(['B', 'A']))).toEqual({ A: both, B: both, C: both })
  })

  it('says only that each match counts its own saving, when every account has one', () => {
    const own = ["Each match counts only its own account's saving."]

    expect(lines(split(['A', 'B', 'C']))).toEqual({ A: own, B: own, C: own })
  })

  it('says nothing while no account has a match', () => {
    expect(lines(split([]))).toEqual({ A: [], B: [], C: [] })
  })

  it('shares nothing between two salaries', () => {
    const apart = split(['A', 'B'], (id) => ({ incomeId: { A: 'salary', B: 'second', C: 'third' }[id]! }))

    expect(lines(apart)).toEqual({ A: [], B: [], C: [] })
    for (const id of ['A', 'B', 'C']) expect(rowLines(apart, id).join()).not.toContain('Counted')
  })

  it('names on each row the account whose match counts it', () => {
    expect(rowLines(split(['A']), 'A')).not.toContain('Counted in the match on A')
    expect(rowLines(split(['A']), 'B')).toEqual(['You add 10% of salary', 'Counted in the match on A'])
    expect(rowLines(split(['B', 'C']), 'A')).toContain('Counted in the match on B')
  })
})

describe('a saving whose income was deleted', () => {
  const gone = () => made([matched(0.5), leftover(fixed(500))], { incomes: [] })

  it('says on its row that it is not counted, and nothing about a match', () => {
    const stored = made([matched(0.5)], { incomes: [salary({ id: 'other-job' })] })

    expect(rowLines(stored, 'a')).toEqual(['Not counted: choose the income again.'])
    // A set amount from what is left that no income stops is still counted.
    expect(rowLines(gone(), 'b')).toEqual(['You add $500 a month'])
  })

  it('is named before its income is deleted, in the order of the list', () => {
    const stops = contribution('b', { from: 'leftover', amount: fixed(500) })

    expect(savingsStoppingWith(made([stops, matched(0.5)]), 'salary')).toEqual(['a', 'b'])
    expect(savingsStoppingWith(made([leftover(fixed(500))]), 'salary')).toEqual([])
  })

  it('joins the names as a sentence does', () => {
    expect([['A'], ['A', 'B'], ['A', 'B', 'C']].map(joinNames)).toEqual(['A', 'A and B', 'A, B and C'])
  })
})

describe('the list of the savings order', () => {
  const fromPay = contribution('a', { match: { rate: 0.5, upToShare: null } })
  const view = (input: PlanDoc) => savingsOrderView(input)!

  it('is nothing while there is no saving and nothing was chosen', () => {
    expect(savingsOrderView(made([]))).toBeNull()
    expect(view(made([], { leftover: { to: 'cash' } })).rest).toBe('Keep in cash')
  })

  it('lists savings from pay with their total, apart from those from what is left', () => {
    const shown = view(made([fromPay, leftover(fixed(500))]))

    expect(shown.fromPay).toEqual([{ id: 'save-a', name: 'a', amount: '10% of Salary' }])
    // Without what the employer adds.
    expect(shown.payTotal).toBe('About $1,000 a month in total.')
    expect(shown.fromRest).toEqual([{ id: 'save-b', name: 'b', amount: '$500 a month' }])
    expect(shown.rest).toBe('Not chosen yet, stays in cash')
  })

  it('leaves out a saving whose income was deleted', () => {
    expect(savingsOrderView(made([contribution('a', { incomeId: 'gone' })]))).toBeNull()
  })

  it('names the chosen account for the rest', () => {
    expect(view(made([], { leftover: { to: 'account', accountId: 'b' } })).rest).toBe('b')
    expect(view(made([], { leftover: { to: 'account', accountId: 'cash' } })).rest).toBe('Keep in cash')
  })

  it.each([
    [0.9, false],
    [1, false],
  ])('says nothing of pay while the shares of one salary add up to %d or less', (first, over) => {
    const second = contribution('b', { amount: percent(1 - first) })

    expect(view(made([contribution('a', { amount: percent(first) }), second])).overPay).toBe(over)
  })

  it('says so when the savings from one salary ask for more than it pays', () => {
    const both = [contribution('a', { amount: percent(0.6) }), contribution('b', { amount: percent(0.6) })]

    expect(view(made(both)).overPay).toBe(true)
  })

  const keeping = (value: number, change: Partial<PlanDoc> = {}) =>
    view(
      made([], {
        accounts: [account('cash', 'cash', 500, { name: 'Wallet' }), account('b', 'brokerage', 0)],
        cashToKeep: { value, source: 'entered' },
        leftover: { to: 'account', accountId: 'b' },
        ...change,
      }),
    ).keep

  it('says where the amount to keep starts, and nothing more while the account holds it', () => {
    expect(keeping(50_000)).toEqual({
      helper:
        'Money left over refills cash to this amount first. Spending can still use cash below it. ' +
        "In today's dollars (January 2027); it rises with inflation. It starts at the balance of Wallet.",
      note: undefined,
    })
  })

  it('says which account counts when there are several cash accounts', () => {
    const accounts = [account('cash', 'cash', 500, { name: 'Wallet' }), account('b', 'savings', 0)]

    expect(keeping(50_000, { accounts }).helper).toContain('Only Wallet counts.')
  })

  it('explains an amount above the balance, and one that changes nothing', () => {
    const above = 'Wallet holds $500 at the plan start. Money left over goes there until it reaches this amount.'

    expect(keeping(60_000).note).toBe(above)
    // Shown for the saving from pay, with nothing saved from what is left and nothing chosen.
    expect(keeping(60_000, { leftover: null, contributions: [contribution('b')] }).note).toBe(
      `${above} This changes nothing while all leftover money stays in cash.`,
    )
    expect(keeping(50_000, { leftover: { to: 'cash' } }).note).toBe(
      'This changes nothing while all leftover money stays in cash.',
    )
  })
})
