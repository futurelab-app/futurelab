/** An account, by its index in the plan, or a place money comes from or goes to outside the accounts. */
export type Pool = number | 'income' | 'expense' | 'market' | 'fee'

export type LedgerEntry = {
  month: number
  from: Pool
  to: Pool
  cents: number
  kind: 'income' | 'expense' | 'growth' | 'fee'
  /** The income or expense that caused it. Growth and fees have none: their account says it all. */
  sourceId: string | null
}

/** 'full' records every posting. 'summary' moves the same money and records none. */
export type DetailLevel = 'full' | 'summary'

/** Holds the balances. Posting is the only way to change one. */
export function createLedger(openingBalances: readonly number[], detail: DetailLevel) {
  const balances = [...openingBalances]
  const entries: LedgerEntry[] = []

  // Anything refused here is a fault in the engine, not something a user can enter.
  function post(entry: LedgerEntry): void {
    const { from, to, cents } = entry
    if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`Cannot post ${cents} cents.`)
    for (const pool of [from, to]) {
      if (typeof pool === 'number' && balances[pool] === undefined) throw new Error(`There is no account ${pool}.`)
    }
    if (typeof from === 'number' && cents > balances[from]!) throw new Error(`Account ${from} would be overdrawn.`)

    if (typeof from === 'number') balances[from]! -= cents
    if (typeof to === 'number') balances[to]! += cents
    if (detail === 'full') entries.push(entry)
  }

  return { balances: balances as readonly number[], entries, post }
}
