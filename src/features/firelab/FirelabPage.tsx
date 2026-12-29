import { TriangleAlert } from 'lucide-react'
import type { PlanDoc } from '@/domain/plan'
import { reloadUnlessDraft } from '@/shared/drafts'
import { formatMonth, formatRoundedMoney } from '@/shared/format'
import { Button } from '@/shared/ui/button'
import { summarizeProjection, usePlan, useProjection } from './services/planning'
import { StarterForm } from './starter/StarterForm'

export function FirelabPage() {
  const state = usePlan()
  if (state.status === 'loading') return null
  if (state.status === 'none') return <StarterForm />
  return <Verdict plan={state.plan} />
}

function Verdict({ plan }: { plan: PlanDoc }) {
  const outcome = useProjection(plan)

  if (!outcome.ok) {
    return (
      <div role="alert" className="flex flex-col items-start gap-4 py-8">
        {outcome.reason === 'too-large' ? (
          <p>These numbers grow too large to calculate. Check your returns and amounts.</p>
        ) : (
          <>
            <p>The projection couldn't be calculated. Your saved plan is unchanged.</p>
            <Button variant="outline" onClick={reloadUnlessDraft}>
              Reload
            </Button>
          </>
        )}
      </div>
    )
  }

  const { firstShortfallMonth, shortfallAge, shortfallCents, endAge } = summarizeProjection(outcome.projection, 'today')
  const short = firstShortfallMonth !== null

  return (
    <div className="py-8">
      <div className={short ? 'flex items-start gap-2 rounded-xl bg-warning-surface p-6' : undefined}>
        {short && <TriangleAlert aria-hidden="true" className="mt-1 size-6 shrink-0 text-warning" />}
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-display">
            {short
              ? `Money runs short in ${formatMonth(firstShortfallMonth)} (age ${shortfallAge}), ${formatRoundedMoney(shortfallCents)} in total.`
              : `Your money lasts until age ${endAge}.`}
          </p>
          <p className="text-sm">Before tax · Today's dollars</p>
        </div>
      </div>
    </div>
  )
}
