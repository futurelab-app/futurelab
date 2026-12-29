import type { PlanDoc } from '@/domain/plan'
import { CashFlowRow } from './CashFlowRow'
import { ExpenseForm } from './ExpenseForm'
import { ItemList } from './ItemList'

export function Expenses({ plan }: { plan: PlanDoc }) {
  return (
    <section aria-labelledby="expenses" className="flex flex-col gap-4">
      <h2 id="expenses">Expenses</h2>
      <ItemList
        kind="expense"
        items={plan.expenses}
        empty={
          plan.expenses.length
            ? null
            : { heading: 'No expenses yet', body: 'Add what you spend so the projection can draw it down.' }
        }
        row={(expense) => <CashFlowRow plan={plan} item={expense} />}
        form={(expense, close) => <ExpenseForm plan={plan} expense={expense} onClose={close} />}
      />
    </section>
  )
}
