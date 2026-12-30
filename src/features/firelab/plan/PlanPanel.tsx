import type { PlanDoc } from '@/domain/plan'
import { Skeleton } from '@/shared/ui/skeleton'
import { AboutYou } from './AboutYou'
import { Accounts } from './Accounts'
import { Assumptions } from './Assumptions'
import { Expenses } from './Expenses'
import { Income } from './Income'
import { Loans } from './Loans'
import { Property } from './Property'
import { SavingsOrder } from './SavingsOrder'

export function PlanPanel({ plan }: { plan: PlanDoc }) {
  return (
    <div className="flex flex-col gap-8">
      <AboutYou plan={plan} />
      <Accounts plan={plan} />
      <SavingsOrder plan={plan} />
      <Property plan={plan} />
      <Loans plan={plan} />
      <Income plan={plan} />
      <Expenses plan={plan} />
      <Assumptions plan={plan} />
    </div>
  )
}

/** Stands where the plan side will be, on a screen wide enough to show it beside the results. */
export function PlanSkeleton() {
  return (
    <div aria-busy="true" className="hidden flex-col gap-4 rounded-xl bg-card p-6 lg:flex">
      {[1, 2, 3, 4, 5, 6].map((field) => (
        <Skeleton key={field} className="h-9" />
      ))}
    </div>
  )
}
