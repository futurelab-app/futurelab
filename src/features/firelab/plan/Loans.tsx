import type { Loan, PlanDoc } from '@/domain/plan'
import { loanRow } from '../services/loanView'
import { ItemList } from './ItemList'
import { LoanForm } from './LoanForm'

function Row({ plan, loan }: { plan: PlanDoc; loan: Loan }) {
  const { owed, type, payment, payoff } = loanRow(plan, loan)

  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium wrap-anywhere">{loan.name}</p>
      <p className="flex flex-wrap gap-x-2">
        <span className="whitespace-nowrap tabular-nums">{owed}</span>
        <span className="text-muted-foreground">{type}</span>
      </p>
      <p className="tabular-nums">{payment}</p>
      <p className="text-muted-foreground">{payoff}</p>
    </div>
  )
}

export function Loans({ plan }: { plan: PlanDoc }) {
  return (
    <section aria-labelledby="loans" className="flex flex-col gap-4">
      <h2 id="loans">Loans and debts</h2>
      <ItemList
        kind="loan"
        items={plan.loans}
        empty={
          plan.loans.length
            ? null
            : {
                heading: 'No loans or debts',
                body: 'Add a mortgage, car loan or other debt so your net worth counts it.',
              }
        }
        row={(loan) => <Row plan={plan} loan={loan} />}
        form={(loan, close) => <LoanForm plan={plan} loan={loan} onClose={close} />}
      />
    </section>
  )
}
