import type { Ref } from 'react'
import type { PlanDoc } from '@/domain/plan'
import { reloadUnlessDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Button } from '@/shared/ui/button'
import { useWide } from '@/shared/useWide'
import type { useProjection } from '../services/planning'
import { leftOverView, verdictView } from '../services/resultsView'
import { useDollarMode } from '../viewStore'
import { ChartSection, ChartSkeleton } from './ChartSection'
import { DollarSwitch } from './DollarSwitch'
import { HowCalculated } from './HowCalculated'
import { LeftOverNote } from './LeftOverNote'
import { ProjectionTable, TableSkeleton } from './ProjectionTable'
import { Verdict, VerdictSkeleton } from './Verdict'

type Props = {
  plan: PlanDoc
  outcome: ReturnType<typeof useProjection>
  /** The top of the results, for moving focus there. */
  ref: Ref<HTMLDivElement>
}

export function ResultsPanel({ plan, outcome, ref }: Props) {
  // On a narrow screen the compact verdict, which is always shown, announces instead.
  const wide = useWide()
  const [mode, setMode] = useDollarMode()
  const view = outcome.ok ? verdictView(plan, outcome.projection, mode) : null
  // What there are figures of. With nothing entered, there are none to show.
  const projection = outcome.ok && view?.kind !== 'empty' ? outcome.projection : null

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-4">
        <DollarSwitch mode={mode} onChange={setMode} startMonth={plan.startMonth} disabled={!projection} />
        <div ref={ref} tabIndex={-1} className="rounded-xl">
          {/* Stays in the page, so that a new verdict is announced. */}
          <div aria-live={wide ? 'polite' : 'off'} aria-atomic="true">
            {view && <Verdict view={view} mode={mode} />}
          </div>
          {!outcome.ok && (
            <div className="flex flex-col items-start gap-4">
              {outcome.reason === 'too-large' ? (
                <ErrorNotice>
                  These numbers grow too large to calculate. Check your inflation, growth rates, returns and amounts.
                </ErrorNotice>
              ) : (
                <>
                  <ErrorNotice>The projection couldn't be calculated. Your saved plan is unchanged.</ErrorNotice>
                  <Button variant="outline" onClick={reloadUnlessDraft}>
                    Reload
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        {projection && <LeftOverNote lines={leftOverView(plan, projection, mode)} />}
      </div>
      {outcome.ok && view && (
        <ChartSection plan={plan} projection={outcome.projection} mode={mode} verdict={view.sentence} />
      )}
      {projection && <ProjectionTable projection={projection} mode={mode} />}
      {outcome.ok && <HowCalculated endAge={plan.members[0]!.endAge.value} />}
    </div>
  )
}

/** Stands where the results will be while the plan loads. */
export function ResultsSkeleton() {
  const [mode, setMode] = useDollarMode()

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-4">
        <DollarSwitch mode={mode} onChange={setMode} disabled />
        <VerdictSkeleton />
      </div>
      <ChartSkeleton mode={mode} />
      <TableSkeleton />
    </div>
  )
}
