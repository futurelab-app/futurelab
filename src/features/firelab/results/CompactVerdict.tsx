import { TriangleAlert } from 'lucide-react'
import type { PlanDoc } from '@/domain/plan'
import type { useProjection } from '../services/planning'
import { verdictView } from '../services/resultsView'

type Props = { plan: PlanDoc; outcome: ReturnType<typeof useProjection>; onSelect: () => void }

export function CompactVerdict({ plan, outcome, onSelect }: Props) {
  // It carries no money, so either kind of dollars gives the same line.
  const view = outcome.ok ? verdictView(plan, outcome.projection, 'today') : null

  return (
    <div aria-live="polite">
      {view && (
        <button
          type="button"
          onClick={onSelect}
          className="flex w-full items-center gap-1 px-4 py-2 text-left text-sm font-semibold sm:px-6"
        >
          {view.kind === 'shortfall' && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />}
          {view.compact}
        </button>
      )}
    </div>
  )
}
