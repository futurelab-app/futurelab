/**
 * A pool that holds a balance, by its number: the plan's accounts in order, then its loans, then its property. Or a
 * place money comes from or goes to outside them.
 */
export type Pool = number | 'income' | 'expense' | 'market' | 'fee' | 'employer' | 'interest'

/** An asset stays at zero or above, and a debt at zero or below. */
export type LedgerPool = { balanceCents: number; debt: boolean }

export type LedgerEntry = {
  month: number
  from: Pool
  to: Pool
  cents: number
  kind:
    | 'income'
    | 'match'
    | 'contribution'
    | 'expense'
    | 'loanPayment'
    | 'interest'
    | 'leftover'
    | 'growth'
    | 'fee'
    | 'valueChange'
  /** The income, expense, loan or contribution that caused it. Growth and fees have none: their account says it all. */
  sourceId: string | null
}

/** 'full' records every posting. 'summary' moves the same money and records none. */
export type DetailLevel = 'full' | 'summary'

/** Holds the balances. Posting is the only way to change one. */
export function createLedger(pools: readonly LedgerPool[], detail: DetailLevel) {
  const balances = pools.map((pool) => pool.balanceCents)
  const entries: LedgerEntry[] = []

  // Anything refused here is a fault in the engine, not something a user can enter.
  function post(entry: LedgerEntry): void {
    const { from, to, cents } = entry
    if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`Cannot post ${cents} cents.`)
    for (const pool of [from, to]) {
      if (typeof pool === 'number' && pools[pool] === undefined) throw new Error(`There is no pool ${pool}.`)
    }
    if (typeof from === 'number' && !pools[from]!.debt && cents > balances[from]!) {
      throw new Error(`Pool ${from} would be overdrawn.`)
    }
    if (typeof to === 'number' && pools[to]!.debt && cents > -balances[to]!) {
      throw new Error(`Debt ${to} would be overpaid.`)
    }

    if (typeof from === 'number') balances[from]! -= cents
    if (typeof to === 'number') balances[to]! += cents
    if (detail === 'full') entries.push(entry)
  }

  return { balances: balances as readonly number[], entries, post }
}
