import { TriangleAlert } from 'lucide-react'
import type { DollarMode } from '@/engines/projection/summary'
import { Skeleton } from '@/shared/ui/skeleton'
import type { VerdictView } from '../services/resultsView'

const DOLLARS: Record<DollarMode, string> = { today: "Today's dollars", future: 'Future dollars' }

export function Verdict({ view, mode }: { view: VerdictView; mode: DollarMode }) {
  const short = view.kind === 'shortfall'

  return (
    // The icon sits above the text on a narrow screen, so that a long amount has the whole width.
    <div className={short ? 'flex flex-col gap-2 rounded-xl bg-warning-surface p-4 sm:flex-row sm:p-6' : undefined}>
      {short && <TriangleAlert aria-hidden="true" className="size-6 shrink-0 text-warning sm:mt-1" />}
      {/* Only an amount too wide for the screen scrolls here, as it is never broken. */}
      <div className="flex min-w-0 flex-col gap-2 overflow-x-auto">
        <p className="text-display">{view.sentence}</p>
        <p>{view.support}</p>
        {view.kind !== 'empty' && (
          <div className="text-sm">
            <p>Before tax · {DOLLARS[mode]}</p>
            <p>Taxes will make this look worse.</p>
          </div>
        )}
      </div>
    </div>
  )
}

export function VerdictSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-2">
      <Skeleton className="h-8" />
      <Skeleton className="h-8 w-2/3" />
    </div>
  )
}
