export type Treatment = 'cash' | 'taxable' | 'preTax' | 'roth' | 'other'
export type ChartGroup = 'cash' | 'investments' | 'retirement'
export type SavingsFrom = 'paycheck' | 'leftover'

const CASH = 'Cash and savings'
const INVESTMENTS = 'Investments'
const WORK = 'Retirement through work'
const OWN = 'Retirement on your own'
const REST = 'Health, education and other'

export type AccountTypeGroup = typeof CASH | typeof INVESTMENTS | typeof WORK | typeof OWN | typeof REST

type Choice = { savingsFrom: SavingsFrom; savingsChoice: boolean }

const PAYCHECK: Choice = { savingsFrom: 'paycheck', savingsChoice: false }
const LEFTOVER: Choice = { savingsFrom: 'leftover', savingsChoice: false }
const CHOOSE_PAYCHECK: Choice = { savingsFrom: 'paycheck', savingsChoice: true }
const CHOOSE_LEFTOVER: Choice = { savingsFrom: 'leftover', savingsChoice: true }

const CHART_GROUPS: Record<AccountTypeGroup, ChartGroup> = {
  [CASH]: 'cash',
  [INVESTMENTS]: 'investments',
  [WORK]: 'retirement',
  [OWN]: 'retirement',
  [REST]: 'investments',
}

function entry<const Id extends string>(
  group: AccountTypeGroup,
  id: Id,
  label: string,
  description: string,
  treatment: Treatment,
  saved: Choice,
) {
  return {
    id,
    group,
    label,
    description,
    treatment,
    ...saved,
    chartGroup: CHART_GROUPS[group],
    matchOffered: (saved === PAYCHECK && group !== CASH) || id === 'hsa',
    workplace: group === WORK,
    spendable: id !== 'plan529',
  }
}

/** Every kind of account, in the order it is offered. */
export const ACCOUNT_TYPES = [
  entry(CASH, 'checking', 'Checking account', 'Money you pay bills from.', 'cash', LEFTOVER),
  entry(CASH, 'savings', 'Savings account', 'Includes high-yield savings.', 'cash', LEFTOVER),
  entry(
    CASH,
    'moneyMarket',
    'Money market account',
    'A savings-like account at a bank or investment firm.',
    'cash',
    LEFTOVER,
  ),
  entry(CASH, 'cd', 'Certificate of deposit (CD)', 'Savings locked for a set time.', 'cash', LEFTOVER),
  entry(
    CASH,
    'cash',
    'Cash or other savings',
    'Cash at home, or cash you have not split by account.',
    'cash',
    LEFTOVER,
  ),
  entry(
    INVESTMENTS,
    'brokerage',
    'Brokerage account',
    'Stocks and funds you hold outside a retirement plan, for example in an investing app.',
    'taxable',
    CHOOSE_LEFTOVER,
  ),
  entry(INVESTMENTS, 'crypto', 'Cryptocurrency', 'The total value of your coins.', 'taxable', CHOOSE_LEFTOVER),
  entry(
    INVESTMENTS,
    'investment',
    'Investment account, type not chosen',
    'Use this if you are not sure. You can choose a type later.',
    'other',
    CHOOSE_LEFTOVER,
  ),
  entry(WORK, '401k', '401(k)', 'A retirement plan from a private employer.', 'preTax', PAYCHECK),
  entry(
    WORK,
    'roth401k',
    'Roth 401(k)',
    'The Roth choice in a 401(k). Your plan statement shows which money is Roth.',
    'roth',
    PAYCHECK,
  ),
  entry(WORK, '403b', '403(b)', 'A retirement plan from a school, hospital or charity.', 'preTax', PAYCHECK),
  entry(WORK, 'roth403b', 'Roth 403(b)', 'The Roth choice in a 403(b).', 'roth', PAYCHECK),
  entry(WORK, '457b', '457(b)', 'A retirement plan often offered by state and local government.', 'preTax', PAYCHECK),
  entry(WORK, 'roth457b', 'Roth 457(b)', 'The Roth choice in a 457(b).', 'roth', PAYCHECK),
  entry(
    WORK,
    'tsp',
    'Thrift Savings Plan (TSP)',
    'The plan for federal employees and the military.',
    'preTax',
    PAYCHECK,
  ),
  entry(WORK, 'rothTsp', 'Roth TSP', 'The Roth choice in the Thrift Savings Plan.', 'roth', PAYCHECK),
  entry(WORK, 'simpleIra', 'SIMPLE IRA', 'A retirement plan some small employers offer.', 'preTax', PAYCHECK),
  entry(OWN, 'traditionalIra', 'Traditional IRA', 'A retirement account you open yourself.', 'preTax', CHOOSE_LEFTOVER),
  entry(OWN, 'rothIra', 'Roth IRA', 'A retirement account you open yourself, the Roth kind.', 'roth', CHOOSE_LEFTOVER),
  entry(
    OWN,
    'sepIra',
    'SEP IRA',
    'A retirement account for self-employed people and small businesses.',
    'preTax',
    CHOOSE_LEFTOVER,
  ),
  entry(
    REST,
    'hsa',
    'Health savings account (HSA)',
    'Savings for medical costs, tied to some health plans.',
    'other',
    CHOOSE_PAYCHECK,
  ),
  entry(
    REST,
    'plan529',
    '529 education savings',
    'Savings for school costs. The plan never uses it to pay living costs.',
    'other',
    LEFTOVER,
  ),
  entry(
    REST,
    'deferredComp',
    'Deferred compensation plan',
    'Pay your employer holds and pays you later.',
    'preTax',
    PAYCHECK,
  ),
  entry(REST, 'annuity', 'Annuity', 'A contract with an insurer. Enter its value today.', 'other', LEFTOVER),
  entry(REST, 'other', 'Other account', 'Anything else that holds money or investments.', 'other', CHOOSE_PAYCHECK),
]

export type AccountType = (typeof ACCOUNT_TYPES)[number]
export type AccountTypeId = AccountType['id']

export const ACCOUNT_TYPE_IDS = ACCOUNT_TYPES.map((type) => type.id)

const BY_ID = Object.fromEntries(ACCOUNT_TYPES.map((type) => [type.id, type])) as Record<AccountTypeId, AccountType>

export const accountType = (id: AccountTypeId): AccountType => BY_ID[id]

export const isCash = (account: { type: AccountTypeId }) => accountType(account.type).treatment === 'cash'
