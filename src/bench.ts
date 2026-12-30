// The timing page: how long the real engine takes on the device that opens it.
import { createStarterPlan, openingBalanceCents, type PlanDoc } from '@/domain/plan'
import { ENGINE_VERSION, simulatePlan } from '@/engines/projection/simulate'

const RUNS = 50
const BUDGET_MS = 100

/** A made-up plan with two accounts, one income and one expense, from January 2027 to the end age. */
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

/** The same money in 20 accounts and 50 items. */
function spreadOut(plan: PlanDoc): PlanDoc {
  const [cash, investment] = plan.accounts
  const openingCents = Math.round(openingBalanceCents(investment!) / 19)
  const investments = Array.from({ length: 19 }, (_, index) => ({
    ...investment!,
    id: `${investment!.id}-${index}`,
    openingCents,
  }))
  return {
    ...plan,
    accounts: [cash!, ...investments],
    incomes: split(plan.incomes[0]!, 10),
    expenses: split(plan.expenses[0]!, 40),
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
  const typical = time(starter('1992-01', 95))
  const largest = time(spreadOut(starter('2011-01', 120)))
  addRow('Typical: 2 accounts, 2 items, 60 years', typical)
  addRow('Largest: 20 accounts, 50 items, 104 years', largest)

  const passed = typical.first < BUDGET_MS && largest.median < BUDGET_MS
  document.getElementById('outcome')!.textContent =
    `${passed ? 'Pass' : 'Fail'}: the typical first run and the largest median must both be under ${BUDGET_MS} ms.`
  document.getElementById('engine')!.textContent = `Engine version ${ENGINE_VERSION}`
}

// After the page has been drawn, so that it says it is running.
requestAnimationFrame(() => setTimeout(run))
