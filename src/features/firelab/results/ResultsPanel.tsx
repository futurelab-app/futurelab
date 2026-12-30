import type { Ref } from 'react'
import type { PlanDoc } from '@/domain/plan'
import { reloadUnlessDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Button } from '@/shared/ui/button'
import { Skeleton } from '@/shared/ui/skeleton'
import { useWide } from '@/shared/useWide'
import { leftOverView, paycheckWarningView } from '../services/leftOverView'
import { usePlanGeneration } from '../services/planEditor'
import type { useProjection } from '../services/planning'
import { verdictView } from '../services/resultsView'
import { useDollarMode } from '../viewStore'
import { ChartSection, ChartSkeleton } from './ChartSection'
import { DollarSwitch } from './DollarSwitch'
import { HowCalculated } from './HowCalculated'
import { LeftOverChoice, type LeftOverHandle } from './LeftOverChoice'
import { PaycheckWarning } from './PaycheckWarning'
import { ProjectionTable, TableSkeleton } from './ProjectionTable'
import { Verdict, VerdictSkeleton } from './Verdict'

type Props = {
  plan: PlanDoc
  outcome: ReturnType<typeof useProjection>
  /** The top of the results, for moving focus there. */
  ref: Ref<HTMLDivElement>
  /** The question about leftover money, for opening it from the plan side. */
  leftOverRef?: Ref<LeftOverHandle>
}

export function ResultsPanel({ plan, outcome, ref, leftOverRef }: Props) {
  // On a narrow screen the compact verdict, which is always shown, announces instead.
  const wide = useWide()
  const [mode, setMode] = useDollarMode()
  const generation = usePlanGeneration()
  const view = outcome.ok ? verdictView(plan, outcome.projection, mode) : null
  // What there are figures of. With nothing entered, there are none to show.
  const projection = outcome.ok && view?.kind !== 'empty' ? outcome.projection : null
  const warning = projection && paycheckWarningView(projection, mode)

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-4">
        <DollarSwitch mode={mode} onChange={setMode} startMonth={plan.startMonth} disabled={!projection} />
        <div ref={ref} tabIndex={-1} className="rounded-xl">
          {/* Stays in the page, so that a new verdict is announced. */}
          <div aria-live={wide ? 'polite' : 'off'} aria-atomic="true" className="flex flex-col gap-4">
            {view && <Verdict view={view} mode={mode} />}
            {warning && <PaycheckWarning sentence={warning} />}
          </div>
          {!outcome.ok && (
            <div className="flex flex-col items-start gap-4">
              {outcome.reason === 'too-large' ? (
                <ErrorNotice>
                  These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns
                  and amounts.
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
        {projection && (
          // A replaced plan must not show what was picked for the old one.
          <LeftOverChoice key={generation} ref={leftOverRef} plan={plan} view={leftOverView(plan, projection, mode)} />
        )}
      </div>
      {outcome.ok && view && (
        <ChartSection plan={plan} projection={outcome.projection} mode={mode} verdict={view.sentence} />
      )}
      {projection && <ProjectionTable plan={plan} projection={projection} mode={mode} />}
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
        <Skeleton className="h-5" />
      </div>
      <ChartSkeleton mode={mode} />
      <TableSkeleton />
    </div>
  )
}
