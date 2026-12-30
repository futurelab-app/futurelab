import { describe, expect, it } from 'vitest'
import { ACCOUNT_TYPES, accountType, isCash, type AccountTypeId } from '@/domain/accountTypes'
import { planSchema } from '@/domain/plan'
import { account, plan, project } from './plans'

const CASH = 'Cash and savings'
const INVESTMENTS = 'Investments'
const WORK = 'Retirement through work'
const OWN = 'Retirement on your own'
const REST = 'Health, education and other'

// The wording of the interface, and the treatment each type is planned to have.
const EXPECTED = [
  [CASH, 'checking', 'Checking account', 'Money you pay bills from.', 'cash', 'leftover'],
  [CASH, 'savings', 'Savings account', 'Includes high-yield savings.', 'cash', 'leftover'],
  [
    CASH,
    'moneyMarket',
    'Money market account',
    'A savings-like account at a bank or investment firm.',
    'cash',
    'leftover',
  ],
  [CASH, 'cd', 'Certificate of deposit (CD)', 'Savings locked for a set time.', 'cash', 'leftover'],
  [CASH, 'cash', 'Cash or other savings', 'Cash at home, or cash you have not split by account.', 'cash', 'leftover'],
  [
    INVESTMENTS,
    'brokerage',
    'Brokerage account',
    'Stocks and funds you hold outside a retirement plan, for example in an investing app.',
    'taxable',
    'leftover, or choose',
  ],
  [INVESTMENTS, 'crypto', 'Cryptocurrency', 'The total value of your coins.', 'taxable', 'leftover, or choose'],
  [
    INVESTMENTS,
    'investment',
    'Investment account, type not chosen',
    'Use this if you are not sure. You can choose a type later.',
    'other',
    'leftover, or choose',
  ],
  [WORK, '401k', '401(k)', 'A retirement plan from a private employer.', 'preTax', 'paycheck'],
  [
    WORK,
    'roth401k',
    'Roth 401(k)',
    'The Roth choice in a 401(k). Your plan statement shows which money is Roth.',
    'roth',
    'paycheck',
  ],
  [WORK, '403b', '403(b)', 'A retirement plan from a school, hospital or charity.', 'preTax', 'paycheck'],
  [WORK, 'roth403b', 'Roth 403(b)', 'The Roth choice in a 403(b).', 'roth', 'paycheck'],
  [WORK, '457b', '457(b)', 'A retirement plan often offered by state and local government.', 'preTax', 'paycheck'],
  [WORK, 'roth457b', 'Roth 457(b)', 'The Roth choice in a 457(b).', 'roth', 'paycheck'],
  [WORK, 'tsp', 'Thrift Savings Plan (TSP)', 'The plan for federal employees and the military.', 'preTax', 'paycheck'],
  [WORK, 'rothTsp', 'Roth TSP', 'The Roth choice in the Thrift Savings Plan.', 'roth', 'paycheck'],
  [WORK, 'simpleIra', 'SIMPLE IRA', 'A retirement plan some small employers offer.', 'preTax', 'paycheck'],
  [
    OWN,
    'traditionalIra',
    'Traditional IRA',
    'A retirement account you open yourself.',
    'preTax',
    'leftover, or choose',
  ],
  [OWN, 'rothIra', 'Roth IRA', 'A retirement account you open yourself, the Roth kind.', 'roth', 'leftover, or choose'],
  [
    OWN,
    'sepIra',
    'SEP IRA',
    'A retirement account for self-employed people and small businesses.',
    'preTax',
    'leftover, or choose',
  ],
  [
    REST,
    'hsa',
    'Health savings account (HSA)',
    'Savings for medical costs, tied to some health plans.',
    'other',
    'paycheck, or choose',
  ],
  [
    REST,
    'plan529',
    '529 education savings',
    'Savings for school costs. The plan never uses it to pay living costs.',
    'other',
    'leftover',
  ],
  [
    REST,
    'deferredComp',
    'Deferred compensation plan',
    'Pay your employer holds and pays you later.',
    'preTax',
    'paycheck',
  ],
  [REST, 'annuity', 'Annuity', 'A contract with an insurer. Enter its value today.', 'other', 'leftover'],
  [REST, 'other', 'Other account', 'Anything else that holds money or investments.', 'other', 'paycheck, or choose'],
]

const ids = (match: (type: (typeof ACCOUNT_TYPES)[number]) => boolean) => ACCOUNT_TYPES.filter(match).map((t) => t.id)

describe('the account types', () => {
  it('are 25, each with its own id', () => {
    expect(ACCOUNT_TYPES).toHaveLength(25)
    expect(new Set(ids(() => true)).size).toBe(25)
  })

  it('have the planned groups, wording, treatment and source of savings, in order', () => {
    const actual = ACCOUNT_TYPES.map((t) => [
      t.group,
      t.id,
      t.label,
      t.description,
      t.treatment,
      t.savingsChoice ? `${t.savingsFrom}, or choose` : t.savingsFrom,
    ])

    expect(actual).toEqual(EXPECTED)
  })

  it('offer a match on workplace accounts, deferred compensation and the health savings account', () => {
    const work = ids((t) => t.group === WORK)

    expect(work).toHaveLength(9)
    expect(ids((t) => t.workplace)).toEqual(work)
    expect(ids((t) => t.matchOffered)).toEqual([...work, 'hsa', 'deferredComp'])
  })

  it('chart retirement accounts apart from cash and other investments', () => {
    for (const type of ACCOUNT_TYPES) {
      const chart = {
        [CASH]: 'cash',
        [WORK]: 'retirement',
        [OWN]: 'retirement',
        [INVESTMENTS]: 'investments',
        [REST]: 'investments',
      }
      expect([type.id, type.chartGroup]).toEqual([type.id, chart[type.group]])
    }
  })

  it('may all be spent from, except the 529', () => {
    expect(ids((t) => !t.spendable)).toEqual(['plan529'])
  })

  it('count as cash only when they are treated as cash', () => {
    expect(ids((t) => isCash({ type: t.id }))).toEqual(['checking', 'savings', 'moneyMarket', 'cd', 'cash'])
  })

  it.each(ACCOUNT_TYPES.map((t) => t.id))('can be saved, reloaded and projected: %s', (id: AccountTypeId) => {
    const saved = plan(2, { accounts: [account('cash', 'cash', 100), account('a', id, 1_000)] })
    const reloaded = planSchema.parse(JSON.parse(JSON.stringify(saved)))

    expect(reloaded).toEqual(saved)
    expect(accountType(reloaded.accounts[1]!.type).id).toBe(id)
    expect(project(reloaded).months.map((m) => m.netWorthCents)).toEqual([110_000, 110_000])
  })
})
