import type { Expense, Income, PlanDoc } from '@/domain/plan'
import { amountPhrase, datePhrase, rowNote } from '../services/cashFlowView'

type CashFlowRowProps = { plan: PlanDoc; item: Income | Expense }

export function CashFlowRow({ plan, item }: CashFlowRowProps) {
  const note = rowNote(plan, item)

  return (
    <div className="flex flex-col gap-1 text-sm">
      {/* Only the name may break inside a word: an amount never wraps in the middle of its number. */}
      <p className="font-medium wrap-anywhere">{item.name}</p>
      {'category' in item && <p className="text-muted-foreground">{item.category}</p>}
      <p className="tabular-nums">{amountPhrase(item)}</p>
      <p className="text-muted-foreground">{datePhrase(plan, item)}</p>
      {note && <p>{note}</p>}
    </div>
  )
}
