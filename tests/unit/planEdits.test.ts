import { describe, expect, it } from 'vitest'
import { MAX_CENTS, planSchema, type Contribution, type PlanDoc } from '@/domain/plan'
import {
  moveContribution,
  putAccount,
  putContribution,
  receivingAccount,
  removeAccount,
  setCashToKeep,
  setLeftover,
} from '@/domain/planEdits'
import { account, contribution, entered, income, plan, START, starter } from './plans'

const saving = (accountId: string): Contribution => ({
  id: `to-${accountId}`,
  accountId,
  from: 'leftover',
  incomeId: null,
  amount: { kind: 'amount', cents: 10_000, frequency: 'monthly', growth: { kind: 'none' } },
  match: null,
})

const two = (change: Partial<PlanDoc> = {}) =>
  plan(12, {
    accounts: [account('cash', 'cash', 500), account('bank', 'savings', 200), account('ira', 'rothIra', 900)],
    ...change,
  })

const kept = (value: number) => ({ value, source: 'default' })

describe('the account that receives income', () => {
  it('is the first cash account', () => {
    const accounts = [account('a', 'brokerage', 1), account('b', 'checking', 2), account('c', 'cash', 3)]

    expect(receivingAccount(plan(12, { accounts })).id).toBe('b')
  })

  it('is kept at its balance in a new plan', () => {
    const made = starter({ cashCents: 250_000 })

    expect(made.cashToKeep).toEqual(kept(250_000))
    expect(made.accounts.map((each) => each.balanceMonth)).toEqual([START, START])
  })
})

describe('putting an account', () => {
  it('replaces the one with the same id, and otherwise adds it at the end', () => {
    const changed = putAccount(two(), account('bank', 'savings', 250))
    const added = putAccount(two(), account('new', '401k', 1))

    expect(changed.accounts.map((each) => [each.id, each.openingCents])).toEqual([
      ['cash', 50_000],
      ['bank', 25_000],
      ['ira', 90_000],
    ])
    expect(added.accounts.map((each) => each.id)).toEqual(['cash', 'bank', 'ira', 'new'])
  })

  it('forgets the choice for leftover money when its new type cannot take any', () => {
    const chosen = { to: 'account', accountId: 'ira' } as const

    expect(putAccount(two({ leftover: chosen }), account('ira', '401k', 900)).leftover).toBeNull()
    expect(putAccount(two({ leftover: chosen }), account('ira', 'brokerage', 900)).leftover).toEqual(chosen)
    expect(putAccount(two({ leftover: chosen }), account('bank', '401k', 200)).leftover).toEqual(chosen)
  })

  it('moves a default amount to keep with the balance of the receiving account', () => {
    expect(putAccount(two(), account('cash', 'cash', 800)).cashToKeep).toEqual(kept(80_000))
  })

  it('leaves the amount to keep alone when that balance is not changed', () => {
    // As after a restart, which raises the amount above the balance.
    const raised = two({ cashToKeep: { value: 51_250, source: 'default' } })

    expect(putAccount(raised, account('cash', 'cash', 500, { name: 'Wallet' })).cashToKeep).toEqual(kept(51_250))
    expect(putAccount(raised, account('bank', 'savings', 999)).cashToKeep).toEqual(kept(51_250))
  })

  it('never moves an amount that was entered', () => {
    const own = two({ cashToKeep: entered(12_300) })

    expect(putAccount(own, account('cash', 'cash', 800)).cashToKeep).toEqual(entered(12_300))
  })

  it('moves a default amount when another account starts to receive income', () => {
    expect(putAccount(two(), account('cash', 'brokerage', 500)).cashToKeep).toEqual(kept(20_000))
  })
})

describe('removing an account', () => {
  it('removes its saving and the choice of it for leftover money', () => {
    const before = two({
      contributions: [saving('ira'), saving('bank')],
      leftover: { to: 'account', accountId: 'ira' },
    })
    const after = removeAccount(before, 'ira')

    expect(after.accounts.map((each) => each.id)).toEqual(['cash', 'bank'])
    expect(after.contributions.map((each) => each.accountId)).toEqual(['bank'])
    expect(after.leftover).toBeNull()
  })

  it('keeps a choice of another place', () => {
    for (const leftover of [{ to: 'cash' as const }, { to: 'account' as const, accountId: 'bank' }]) {
      expect(removeAccount(two({ leftover }), 'ira').leftover).toEqual(leftover)
    }
  })

  it('moves a default amount to keep when the receiving account goes', () => {
    expect(removeAccount(two(), 'cash').cashToKeep).toEqual(kept(20_000))
    expect(removeAccount(two({ cashToKeep: entered(7) }), 'cash').cashToKeep).toEqual(entered(7))
  })

  it('changes nothing for an account that is not there', () => {
    expect(JSON.stringify(removeAccount(two(), 'gone'))).toBe(JSON.stringify(two()))
  })
})

describe('storing the saving of an account', () => {
  const stored = () => two({ contributions: [saving('ira'), saving('bank')] })

  it('replaces the one the account has, in its place', () => {
    const changed = {
      ...saving('ira'),
      id: 'other',
      amount: { kind: 'percent' as const, share: 0.1 },
      incomeId: 'salary',
    }
    const next = putContribution(stored(), 'ira', changed)

    expect(next.contributions).toEqual([changed, saving('bank')])
  })

  it('adds a first one at the end, where it is filled last', () => {
    const next = putContribution(stored(), 'cash', saving('cash'))

    expect(next.contributions.map((each) => each.accountId)).toEqual(['ira', 'bank', 'cash'])
  })

  it('removes it for none, and changes nothing where there is none', () => {
    expect(putContribution(stored(), 'ira', null).contributions).toEqual([saving('bank')])
    expect(putContribution(stored(), 'cash', null).contributions).toEqual(stored().contributions)
  })

  it('keeps a match only for a saving from pay into a type that offers one', () => {
    const matched = (type: Parameters<typeof account>[1], from: Contribution['from'] = 'paycheck') => {
      const before = plan(12, {
        accounts: [account('cash', 'cash', 0), account('to', type, 0)],
        incomes: [income()],
      })
      const given = contribution('to', { from, match: { rate: 0.5, upToShare: null } })
      return putContribution(before, 'to', given).contributions[0]!.match
    }

    expect(matched('401k')).toEqual({ rate: 0.5, upToShare: null })
    expect(matched('hsa')).toEqual({ rate: 0.5, upToShare: null })
    expect(matched('hsa', 'leftover')).toBeNull()
    for (const type of ['rothIra', 'brokerage', 'checking', 'other'] as const) expect(matched(type)).toBeNull()
  })
})

describe('moving a saving from what is left', () => {
  const fromPay = { ...saving('work'), from: 'paycheck' as const, incomeId: 'salary' }
  const gone = { ...saving('bank'), incomeId: 'deleted' }
  const holding = (contributions: Contribution[]) =>
    two({
      accounts: ['cash', 'ira', 'work', 'bank', 'broker'].map((id) =>
        account(id, id === 'cash' ? 'cash' : id === 'work' ? '401k' : 'brokerage', 0),
      ),
      incomes: [income()],
      contributions,
    })
  const order = (changed: PlanDoc) => changed.contributions.map((each) => each.accountId)

  it('swaps the second with the one before it, past a saving from pay stored between them', () => {
    const before = holding([saving('ira'), fromPay, saving('broker')])

    expect(order(moveContribution(before, 'to-broker', 'up'))).toEqual(['broker', 'work', 'ira'])
    expect(order(moveContribution(before, 'to-ira', 'down'))).toEqual(['broker', 'work', 'ira'])
  })

  it.each([
    ['the first up', 'to-ira', 'up'],
    ['the last down', 'to-broker', 'down'],
    ['a saving from pay', 'to-work', 'up'],
    ['a saving that is not there', 'gone', 'down'],
  ] as const)('returns the same plan for %s', (_, id, direction) => {
    const before = holding([saving('ira'), fromPay, saving('broker')])

    expect(moveContribution(before, id, direction)).toBe(before)
  })

  it('passes over a saving whose income was deleted, and one into the account the pay arrives in', () => {
    const before = holding([saving('ira'), gone, saving('cash'), saving('broker')])

    expect(order(moveContribution(before, 'to-broker', 'up'))).toEqual(['broker', 'bank', 'cash', 'ira'])
    expect(moveContribution(before, 'to-bank', 'up')).toBe(before)
  })

  it('keeps the place of an account that is saved again, and puts a new saving at the end', () => {
    const moved = moveContribution(holding([saving('ira'), saving('broker')]), 'to-broker', 'up')
    const again = putContribution(moved, 'broker', saving('broker'))
    const added = putContribution(again, 'bank', saving('bank'))

    expect(order(added)).toEqual(['broker', 'ira', 'bank'])
  })
})

describe('the amount of cash to keep', () => {
  it('is marked as entered once it is set', () => {
    expect(setCashToKeep(two(), 12_300).cashToKeep).toEqual(entered(12_300))
  })

  it('goes back to the opening balance of the receiving account, marked as default', () => {
    expect(setCashToKeep(two({ cashToKeep: entered(7) }), null).cashToKeep).toEqual(kept(50_000))
  })

  it('follows the balance of that account only while it is the default', () => {
    const reset = setCashToKeep(two({ cashToKeep: entered(7) }), null)

    expect(putAccount(reset, account('cash', 'cash', 800)).cashToKeep).toEqual(kept(80_000))
    expect(putAccount(setCashToKeep(two(), 7), account('cash', 'cash', 800)).cashToKeep).toEqual(entered(7))
  })

  it.each([0, MAX_CENTS])('accepts %i cents', (cents) => {
    const changed = setCashToKeep(two(), cents)

    expect(planSchema.parse(changed).cashToKeep).toEqual(entered(cents))
  })
})

describe('choosing where leftover money goes', () => {
  it.each([{ to: 'cash' }, { to: 'account', accountId: 'ira' }, null] as const)('stores %o', (choice) => {
    const before = two({ leftover: { to: 'account', accountId: 'bank' } })

    expect(setLeftover(before, choice).leftover).toEqual(choice)
  })
})
