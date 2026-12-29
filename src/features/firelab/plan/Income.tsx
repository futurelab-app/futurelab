import type { PlanDoc } from '@/domain/plan'
import { CashFlowRow } from './CashFlowRow'
import { IncomeForm } from './IncomeForm'
import { ItemList } from './ItemList'

export function Income({ plan }: { plan: PlanDoc }) {
  return (
    <section aria-labelledby="income" className="flex flex-col gap-4">
      <h2 id="income">Income</h2>
      <ItemList
        kind="income"
        items={plan.incomes}
        empty={
          plan.incomes.length ? null : { heading: 'No income yet', body: 'Add income to see it in the projection.' }
        }
        row={(income) => <CashFlowRow plan={plan} item={income} />}
        form={(income, close) => <IncomeForm plan={plan} income={income} onClose={close} />}
      />
    </section>
  )
}
