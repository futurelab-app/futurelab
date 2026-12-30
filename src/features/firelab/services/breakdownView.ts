import { isCash } from '@/domain/accountTypes'
import { growCents, roundCents } from '@/domain/money'
import { openingBalanceCents, type PlanDoc } from '@/domain/plan'
import { simulatePlan, type LedgerEntry, type Projection } from '@/engines/projection/simulate'
import { divisors, type DollarMode } from '@/engines/projection/summary'
import { formatCents, formatMonth } from '@/shared/format'

export type Line = { label: string; cents: number }

/** One account, property or loan: what it held or owed before and after, or one sentence once a loan is paid off. */
export type Block =
  { name: string; start: Line; lines: Line[]; end: Line; notes: string[] } | { name: string; text: string }

export type Breakdown = {
  netWorth: { start: Line; moneyIn: Line[]; moneyOut: Line[]; remainder: Line | null; end: Line }
  /** What went from one place to another and left net worth as it was. */
  moved: Line[]
  balances: Block[]
}

let last: { plan: PlanDoc; projection: Projection | null } | undefined

function projectionOf(plan: PlanDoc): Projection | null {
  if (last?.plan !== plan) {
    const outcome = simulatePlan(plan)
    last = { plan, projection: outcome.ok ? outcome.projection : null }
  }
  return last.projection
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const line = (label: string, value: number): Line => ({ label, cents: roundCents(value) })

const nonZero = (lines: Line[]) => lines.filter(({ cents }) => cents !== 0)

/** What is left between the rounded lines and the rounded end. Only today's dollars have any. */
function remainderOf(start: Line, lines: Line[], end: Line, mode: DollarMode): Line | null {
  if (mode !== 'today') return null
  const cents = end.cents - start.cents - sum(lines.map((item) => item.cents))
  return cents === 0 ? null : { label: 'Inflation and rounding', cents }
}

/**
 * The movements of the months `from` to `to`, both included, added up from the ledger. Null when the plan has no
 * projection or does not have those months.
 */
export function breakdownView(
  plan: PlanDoc,
  { from, to, mode }: { from: number; to: number; mode: DollarMode },
): Breakdown | null {
  const projection = projectionOf(plan)
  if (!projection || from < projection.startMonth || to >= projection.endMonth || from > to) return null

  const { months, startMonth } = projection
  const first = from - startMonth
  const lastIndex = to - startMonth
  const span = months.slice(first, lastIndex + 1)

  const flow = (month: number) => divisors(months[month - startMonth]!, mode).flow
  const atEnd = (month: number) => divisors(months[month - startMonth]!, mode).balance
  const valued = projection.entries
    .filter((entry) => entry.month >= from && entry.month <= to)
    .map((entry) => {
      const marketMade = entry.kind === 'growth' || entry.kind === 'fee' || entry.kind === 'valueChange'
      return { ...entry, value: entry.cents / (marketMade ? atEnd(entry.month) : flow(entry.month)) }
    })
  const total = (matches: (entry: LedgerEntry) => boolean) => sum(valued.filter(matches).map((entry) => entry.value))
  const short = (kind: 'expense' | 'loan', sourceId: string | null) =>
    sum(
      projection.shortfalls
        .filter((item) => item.month >= from && item.month <= to && item.kind === kind)
        .filter((item) => sourceId === null || item.sourceId === sourceId)
        .map((item) => item.cents / flow(item.month)),
    )

  // Balances are read at their own moment: before the first month of the plan, or after a month.
  const balancesAfter = (index: number) => {
    const month = months[index]
    if (month) {
      const { balance } = divisors(month, mode)
      return {
        accounts: month.closingCents.map((cents) => cents / balance),
        owed: month.owedCents.map((cents) => cents / balance),
        properties: month.propertyCents.map((cents) => cents / balance),
        netWorth: month.netWorthCents / balance,
      }
    }
    const accounts = plan.accounts.map(openingBalanceCents)
    const owed = plan.loans.map((loan) => loan.balanceCents)
    const properties = plan.properties.map((property) => property.valueCents)
    return { accounts, owed, properties, netWorth: sum(accounts) + sum(properties) - sum(owed) }
  }
  const before = balancesAfter(first - 1)
  const after = balancesAfter(lastIndex)

  // Ledger pools are the accounts, then the loans, then the property.
  const accounts = plan.accounts.map((account, pool) => ({ ...account, pool }))
  const loans = plan.loans.map((loan, index) => ({ ...loan, pool: accounts.length + index }))
  const properties = plan.properties.map((property, index) => ({
    ...property,
    pool: accounts.length + loans.length + index,
  }))
  const receiving = accounts.find(isCash)!

  const changeOf = (kind: LedgerEntry['kind'], pool: number) =>
    total((e) => e.kind === kind && e.to === pool) - total((e) => e.kind === kind && e.from === pool)
  const ofMarket = (kind: LedgerEntry['kind']) =>
    total((e) => e.kind === kind && e.from === 'market') - total((e) => e.kind === kind && e.to === 'market')

  const netWorth = () => {
    const start = line('Net worth at the start', before.netWorth)
    const end = line('Net worth at the end', after.netWorth)
    const moneyIn = nonZero([
      ...plan.incomes.map((income) =>
        line(
          income.name,
          total((e) => e.kind === 'income' && e.sourceId === income.id),
        ),
      ),
      ...accounts.map((account) =>
        line(
          `Employer adds (${account.name})`,
          total((e) => e.kind === 'match' && e.to === account.pool),
        ),
      ),
      line('Growth', ofMarket('growth')),
      line('Change in property value', ofMarket('valueChange')),
    ])
    const moneyOut = nonZero([
      // Spending in full: what was paid, and what nobody covered.
      ...plan.expenses.map((expense) =>
        line(
          expense.name,
          -total((e) => e.kind === 'expense' && e.sourceId === expense.id) - short('expense', expense.id),
        ),
      ),
      line('Spending not covered, so not paid', short('expense', null)),
      ...loans.map((loan) =>
        line(`Interest on ${loan.name}`, -total((e) => e.kind === 'interest' && e.sourceId === loan.id)),
      ),
      line('Fees', -total((e) => e.kind === 'fee')),
    ])
    return { start, moneyIn, moneyOut, remainder: remainderOf(start, [...moneyIn, ...moneyOut], end, mode), end }
  }

  const moved = nonZero([
    ...accounts.map((account) =>
      line(
        `You add to ${account.name}`,
        total((e) => e.kind === 'contribution' && e.to === account.pool),
      ),
    ),
    ...accounts.map((account) =>
      line(
        `Leftover cash to ${account.name}`,
        total((e) => e.kind === 'leftover' && e.to === account.pool),
      ),
    ),
    ...accounts
      .filter((account) => account.pool !== receiving.pool)
      .map((account) =>
        line(
          `Taken from ${account.name} to cover spending`,
          total((e) => (e.kind === 'expense' || e.kind === 'loanPayment') && e.from === account.pool),
        ),
      ),
    // A payment that does not reach the interest pays nothing off.
    ...loans.map((loan) =>
      line(
        `Paid off on ${loan.name}`,
        Math.max(
          0,
          total((e) => e.kind === 'loanPayment' && e.sourceId === loan.id) -
            total((e) => e.kind === 'interest' && e.sourceId === loan.id),
        ),
      ),
    ),
  ])

  const block = (name: string, start: Line, movements: Line[], end: Line, notes: string[] = []): Block => {
    const lines = nonZero(movements)
    const remainder = remainderOf(start, lines, end, mode)
    return { name, start, lines: remainder ? [...lines, remainder] : lines, end, notes }
  }

  const cashNotes = (end: Line) => {
    const notes: string[] = []
    const refill = roundCents(sum(span.map((month) => month.refillCents / flow(month.month))))
    if (refill > 0) notes.push(`Of what was left over, ${formatCents(refill)} stayed to refill cash.`)

    const lastMonth = months[lastIndex]!
    const keepCents = growCents(plan.cashToKeep.value, plan.assumptions.inflation.value, lastIndex)
    if (lastMonth.closingCents[receiving.pool]! < keepCents) {
      const keep = roundCents(keepCents / flow(to))
      // Taken from the two figures on screen, so that they add up in either kind of dollars.
      const below = keep - end.cents
      if (below > 0) {
        notes.push(`${formatCents(below)} below the amount you keep in cash (${formatCents(keep)}).`)
      }
    }
    return notes
  }

  const accountBlock = (account: (typeof accounts)[number]) => {
    const { pool } = account
    const end = line('End', after.accounts[pool]!)
    const sentTo = (kind: LedgerEntry['kind'], label: string) =>
      accounts.map((other) =>
        line(`${label} ${other.name}`, -total((e) => e.kind === kind && e.from === pool && e.to === other.pool)),
      )
    const movements = [
      ...plan.incomes.map((income) =>
        line(
          income.name,
          total((e) => e.kind === 'income' && e.to === pool && e.sourceId === income.id),
        ),
      ),
      line(
        'You add',
        total((e) => e.kind === 'contribution' && e.to === pool),
      ),
      line(
        'Employer adds',
        total((e) => e.kind === 'match' && e.to === pool),
      ),
      line(
        'Leftover cash',
        total((e) => e.kind === 'leftover' && e.to === pool),
      ),
      ...sentTo('contribution', 'You add to'),
      ...loans.map((loan) =>
        line(
          `Payment on ${loan.name}`,
          -total((e) => e.kind === 'loanPayment' && e.from === pool && e.sourceId === loan.id),
        ),
      ),
      ...plan.expenses.map((expense) =>
        line(expense.name, -total((e) => e.kind === 'expense' && e.from === pool && e.sourceId === expense.id)),
      ),
      ...sentTo('leftover', 'Leftover cash to'),
      line('Growth', changeOf('growth', pool)),
      line('Fees', -total((e) => e.kind === 'fee' && e.from === pool)),
    ]
    const notes = pool === receiving.pool ? cashNotes(end) : []
    return block(account.name, line('Start', before.accounts[pool]!), movements, end, notes)
  }

  const loanBlock = (loan: (typeof loans)[number], index: number): Block => {
    if (loan.balanceCents > 0 && before.owed[index] === 0) {
      const paidOff = months.find((month) => month.owedCents[index] === 0)!.month
      return { name: loan.name, text: `Paid off in ${formatMonth(paidOff)}.` }
    }
    const notCovered = roundCents(short('loan', loan.id))
    return block(
      loan.name,
      line('Owed at the start', before.owed[index]!),
      [
        line(
          'Interest added',
          total((e) => e.kind === 'interest' && e.from === loan.pool),
        ),
        line('Payment', -total((e) => e.kind === 'loanPayment' && e.to === loan.pool)),
      ],
      line('Owed at the end', after.owed[index]!),
      notCovered > 0 ? [`${formatCents(notCovered)} of the payment was not covered.`] : [],
    )
  }

  return {
    netWorth: netWorth(),
    moved,
    balances: [
      ...accounts.map(accountBlock),
      ...properties.map((property, index) =>
        block(
          property.name,
          line('Start', before.properties[index]!),
          [line('Change in value', changeOf('valueChange', property.pool))],
          line('End', after.properties[index]!),
        ),
      ),
      ...loans.map(loanBlock),
    ],
  }
}
