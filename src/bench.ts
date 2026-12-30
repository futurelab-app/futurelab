// The timing page: how long the real engine takes on the device that opens it.
import { createStarterPlan, openingBalanceCents, type PlanDoc } from '@/domain/plan'
import { ENGINE_VERSION, simulatePlan } from '@/engines/projection/simulate'

const RUNS = 50
const BUDGET_MS = 100

/** A made-up plan with one income and one expense, from January 2027 to the end age. */
function starter(birthMonth: string, endAge: number): PlanDoc {
  let count = 0
  const plan = createStarterPlan(
    {
      birthMonth,
      retirementAge: 65,
      cashCents: 2_000_000,
      investmentCents: 20_000_000,
      yearlyIncomeCents: 8_000_000,
      yearlySpendingCents: 5_000_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
  return { ...plan, members: [{ ...plan.members[0]!, endAge: { value: endAge, source: 'entered' } }] }
}

/** One item split into several that add up to about the same. */
const split = <T extends { id: string; amountCents: number }>(item: T, count: number): T[] =>
  Array.from({ length: count }, (_, index) => ({
    ...item,
    id: `${item.id}-${index}`,
    amountCents: Math.round(item.amountCents / count),
  }))

const PAYMENT = { kind: 'amount', frequency: 'monthly', growth: { kind: 'none' } } as const

/** Saves 10% of the pay into an account, half of it matched up to 6%. */
const fromPay = (accountId: string, incomeId: string) => ({
  id: `from-pay-${accountId}`,
  accountId,
  from: 'paycheck' as const,
  incomeId,
  amount: { kind: 'percent' as const, share: 0.1 },
  match: { rate: 0.5, upToShare: 0.06 },
})

/** Saves $200 a month into an account from what is left. */
const fromLeftOver = (accountId: string) => ({
  id: `from-left-over-${accountId}`,
  accountId,
  from: 'leftover' as const,
  incomeId: null,
  amount: { ...PAYMENT, cents: 20_000 },
  match: null,
})

/** A home and the mortgage on it. */
const home = (plan: PlanDoc, count: number) => ({
  properties: Array.from({ length: count }, (_, index) => ({
    id: `home-${index}`,
    ownerId: plan.members[0]!.id,
    kind: 'home' as const,
    name: 'Home',
    valueCents: Math.round(40_000_000 / count),
    change: { kind: 'inflation' as const },
    balanceMonth: plan.startMonth,
  })),
  loans: Array.from({ length: count }, (_, index) => ({
    id: `mortgage-${index}`,
    ownerId: plan.members[0]!.id,
    kind: 'mortgage' as const,
    name: 'Mortgage',
    balanceCents: Math.round(30_000_000 / count),
    annualRate: 0.065,
    paymentCents: Math.round(190_000 / count),
    balanceMonth: plan.startMonth,
  })),
})

/** The same plan with a 401(k), a saving from what is left, a home and its mortgage. */
function typicalPlan(plan: PlanDoc): PlanDoc {
  const [cash, investment] = plan.accounts
  const work = { ...investment!, id: 'work', type: '401k' as const, name: '401(k)' }
  return {
    ...plan,
    accounts: [cash!, investment!, work],
    contributions: [fromPay(work.id, plan.incomes[0]!.id), fromLeftOver(investment!.id)],
    leftover: { to: 'account', accountId: investment!.id },
    ...home(plan, 1),
  }
}

/** The same money in 20 accounts and 50 items, with 10 savings, 10 loans and 10 properties. */
function spreadOut(plan: PlanDoc): PlanDoc {
  const [cash, investment] = plan.accounts
  const openingCents = Math.round(openingBalanceCents(investment!) / 19)
  const investments = Array.from({ length: 19 }, (_, index) => ({
    ...investment!,
    id: `${investment!.id}-${index}`,
    type: index < 5 ? ('401k' as const) : investment!.type,
    openingCents,
  }))
  const incomes = split(plan.incomes[0]!, 10)
  return {
    ...plan,
    accounts: [cash!, ...investments],
    incomes,
    expenses: split(plan.expenses[0]!, 40),
    contributions: [
      ...investments.slice(0, 5).map((account, index) => fromPay(account.id, incomes[index]!.id)),
      ...investments.slice(5, 10).map((account) => fromLeftOver(account.id)),
    ],
    leftover: { to: 'account', accountId: investments.at(-1)!.id },
    ...home(plan, 10),
  }
}

/** Times in milliseconds: of the first run, the middle one and the slowest. */
function time(plan: PlanDoc) {
  const runs: number[] = []
  for (let run = 0; run < RUNS; run++) {
    const before = performance.now()
    const outcome = simulatePlan(plan)
    runs.push(performance.now() - before)
    if (!outcome.ok) throw new Error('The plan could not be calculated.')
  }
  const sorted = [...runs].sort((a, b) => a - b)
  return { first: runs[0]!, median: (sorted[RUNS / 2 - 1]! + sorted[RUNS / 2]!) / 2, worst: sorted[RUNS - 1]! }
}

const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

const counts = (plan: PlanDoc) =>
  [
    counted(plan.accounts.length, 'account'),
    counted(plan.incomes.length + plan.expenses.length, 'item'),
    counted(plan.contributions.length, 'saving'),
    counted(plan.loans.length, 'loan'),
    counted(plan.properties.length, 'property', 'properties'),
  ].join(', ')

function addRow(name: string, times: ReturnType<typeof time>) {
  const row = document.getElementById('times')!.appendChild(document.createElement('tr'))
  const header = row.appendChild(document.createElement('th'))
  header.scope = 'row'
  header.textContent = name
  for (const value of [times.first, times.median, times.worst]) {
    row.appendChild(document.createElement('td')).textContent = `${value.toFixed(1)} ms`
  }
}

function run() {
  // The typical plan goes first, so that its first run is the engine's first.
  const small = typicalPlan(starter('1992-01', 95))
  const large = spreadOut(starter('2011-01', 120))
  const typical = time(small)
  const largest = time(large)
  addRow(`Typical: ${counts(small)}, 60 years`, typical)
  addRow(`Largest: ${counts(large)}, 104 years`, largest)

  const passed = typical.first < BUDGET_MS && largest.median < BUDGET_MS
  document.getElementById('outcome')!.textContent =
    `${passed ? 'Pass' : 'Fail'}: the typical first run and the largest median must both be under ${BUDGET_MS} ms.`
  document.getElementById('engine')!.textContent = `Engine version ${ENGINE_VERSION}`
}

// After the page has been drawn, so that it says it is running.
requestAnimationFrame(() => setTimeout(run))
