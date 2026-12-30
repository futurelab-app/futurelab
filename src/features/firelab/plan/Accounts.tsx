import { accountType, isCash } from '@/domain/accountTypes'
import { openingBalanceCents, type Account, type PlanDoc } from '@/domain/plan'
import { leftoverAccount, receivingAccount } from '@/domain/planEdits'
import { formatMoney, formatRate } from '@/shared/format'
import { Badge } from '@/shared/ui/badge'
import { rowLines } from '../services/contributionView'
import { AccountForm } from './AccountForm'
import { ItemList } from './ItemList'

type RowProps = { account: Account; receives: boolean; leftOver: boolean; saves: string[] }

function Row({ account, receives, leftOver, saves }: RowProps) {
  const own = [
    account.annualReturn !== null && `Return ${formatRate(account.annualReturn)}%`,
    account.annualFee !== null && `Fee ${formatRate(account.annualFee)}%`,
  ].filter(Boolean)

  return (
    <div className="flex flex-col items-start gap-1 text-sm">
      <p className="max-w-full font-medium wrap-anywhere">{account.name}</p>
      <p className="flex flex-wrap gap-x-2">
        <span className="whitespace-nowrap tabular-nums">{formatMoney(openingBalanceCents(account))}</span>
        <span className="text-muted-foreground">{accountType(account.type).label}</span>
      </p>
      {saves.map((line) => (
        <p key={line} className="max-w-full wrap-anywhere">
          {line}
        </p>
      ))}
      {own.length > 0 && (
        <p className="flex flex-wrap gap-x-2 text-muted-foreground">
          {own.map((text) => (
            <span key={String(text)}>{text}</span>
          ))}
        </p>
      )}
      {receives && <Badge className="whitespace-normal">Receives your income</Badge>}
      {leftOver && <Badge className="whitespace-normal">Gets leftover cash</Badge>}
      {account.type === 'investment' && (
        <>
          <Badge className="whitespace-normal">Choose a type</Badge>
          <p className="text-muted-foreground">
            Pick the account type when you know it. Some results will need it later.
          </p>
        </>
      )}
    </div>
  )
}

export function Accounts({ plan }: { plan: PlanDoc }) {
  const receiving = receivingAccount(plan).id
  const chosen = leftoverAccount(plan)?.id
  const invested = !plan.accounts.every(isCash)
  const kept = plan.accounts.some((account) => !accountType(account.type).spendable)

  return (
    <section aria-labelledby="accounts" className="flex flex-col gap-4">
      <h2 id="accounts">Accounts</h2>
      <p className="text-sm text-muted-foreground">
        Spending comes from cash first, then your other accounts in the order shown.
        {kept && ' A 529 is never used for it.'}
      </p>
      <ItemList
        kind="account"
        items={plan.accounts}
        empty={invested ? null : { body: 'No investment or retirement accounts yet.' }}
        row={(account) => (
          <Row
            account={account}
            receives={account.id === receiving}
            leftOver={account.id === chosen}
            saves={rowLines(plan, account.id)}
          />
        )}
        form={(account, close) => <AccountForm plan={plan} account={account} onClose={close} />}
      />
    </section>
  )
}
