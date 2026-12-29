import { openingBalanceCents, type Account, type PlanDoc } from '@/domain/plan'
import { formatMoney, formatRate } from '@/shared/format'
import { Badge } from '@/shared/ui/badge'
import { AccountForm } from './AccountForm'
import { ItemList } from './ItemList'

function Row({ account, receives }: { account: Account; receives: boolean }) {
  const own = [
    account.annualReturn !== null && `Return ${formatRate(account.annualReturn)}%`,
    account.annualFee !== null && `Fee ${formatRate(account.annualFee)}%`,
  ].filter(Boolean)

  return (
    <div className="flex flex-col items-start gap-1 text-sm">
      <p className="max-w-full font-medium wrap-anywhere">{account.name}</p>
      <p className="flex flex-wrap gap-x-2">
        <span className="whitespace-nowrap tabular-nums">{formatMoney(openingBalanceCents(account))}</span>
        <span className="text-muted-foreground">{account.type === 'cash' ? 'Cash' : 'Investment'}</span>
      </p>
      {own.length > 0 && (
        <p className="flex flex-wrap gap-x-2 text-muted-foreground">
          {own.map((text) => (
            <span key={String(text)}>{text}</span>
          ))}
        </p>
      )}
      {receives && <Badge className="whitespace-normal">Receives unspent income</Badge>}
    </div>
  )
}

export function Accounts({ plan }: { plan: PlanDoc }) {
  // Unspent income goes to the first cash account.
  const receiving = plan.accounts.find((account) => account.type === 'cash')?.id
  const invested = plan.accounts.some((account) => account.type === 'investment')

  return (
    <section aria-labelledby="accounts" className="flex flex-col gap-4">
      <h2 id="accounts">Accounts</h2>
      <ItemList
        kind="account"
        items={plan.accounts}
        empty={invested ? null : { body: 'No investment accounts. Unspent income stays in cash either way.' }}
        row={(account) => <Row account={account} receives={account.id === receiving} />}
        form={(account, close) => <AccountForm plan={plan} account={account} onClose={close} />}
      />
    </section>
  )
}
