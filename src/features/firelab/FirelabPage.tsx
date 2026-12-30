import { cn } from 'cn'
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { PlanDoc } from '@/domain/plan'
import { useHasDraft } from '@/shared/drafts'
import { StickySlot, useSkipLink } from '@/shared/ShellSlots'
import { Skeleton } from '@/shared/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { useTall, useWide } from '@/shared/useWide'
import { PlanPanel, PlanSkeleton } from './plan/PlanPanel'
import { ShowPlan } from './plan/showPlan'
import { preloadChart } from './results/ChartSection'
import { CompactVerdict } from './results/CompactVerdict'
import { ResultsPanel, ResultsSkeleton } from './results/ResultsPanel'
import { usePlan, useProjection } from './services/planning'
import { StarterForm, type Creation } from './starter/StarterForm'

export function FirelabPage() {
  const state = usePlan()
  const hasDraft = useHasDraft()
  const [onStarter, setOnStarter] = useState(false)
  const [creation, setCreation] = useState<Creation>('none')

  // Once, on the starter form too: a first visit can go offline before there is a plan to draw.
  useEffect(() => preloadChart(), [])

  // A plan that this tab did not create leaves a filled form in place, so that what was typed can be copied.
  const showStarter = state.status === 'none' || (onStarter && hasDraft && creation !== 'created')
  if (state.status !== 'loading' && showStarter !== onStarter) {
    setOnStarter(showStarter)
    if (showStarter) setCreation('none')
  }

  if (state.status !== 'loading' && showStarter) {
    const createdElsewhere = state.status === 'ready' && creation === 'none'
    return <StarterForm createdElsewhere={createdElsewhere} onCreation={setCreation} />
  }
  if (state.status === 'ready') return <PlanAndResults plan={state.plan} created={creation === 'created'} />

  return (
    <>
      <StickySlot>
        <Skeleton className="mx-4 my-2 h-5 sm:mx-6" />
      </StickySlot>
      <div className="py-8 lg:grid lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <PlanSkeleton />
        <ResultsSkeleton />
      </div>
    </>
  )
}

type Tab = 'plan' | 'results'

// Side by side, both are plain parts of the page: neither is hidden, and there is no tab to name them.
const BOTH_SHOWN = { hidden: false, inert: false, role: undefined, 'aria-labelledby': undefined, tabIndex: undefined }

function PlanAndResults({ plan, created }: { plan: PlanDoc; created: boolean }) {
  const outcome = useProjection(plan)
  const wide = useWide()
  const tall = useTall()
  const [tab, setTab] = useState<Tab>('results')
  const results = useRef<HTMLDivElement>(null)

  function focusResults() {
    // From the top of the page, nothing lies over the verdict.
    window.scrollTo(0, 0)
    results.current?.focus()
  }

  function showResults() {
    flushSync(() => setTab('results'))
    focusResults()
  }

  useSkipLink('Skip to results', showResults)

  // Flushed, so that the caller can focus something on that side right away.
  const showPlan = useCallback(() => flushSync(() => setTab('plan')), [])

  // Straight after the starter form, when the results are already the selected side.
  useEffect(() => {
    if (created) focusResults()
  }, [created])

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
      <StickySlot>
        <CompactVerdict plan={plan} outcome={outcome} onSelect={showResults} />
        <TabsList activateOnFocus className="px-4 sm:px-6">
          <TabsTrigger value="plan">Plan</TabsTrigger>
          <TabsTrigger value="results">Results</TabsTrigger>
        </TabsList>
      </StickySlot>
      {/* Both sides stay in the page at every width, so that typed text survives tabs and resizing. */}
      <div className="py-8 lg:grid lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <TabsContent
          value="plan"
          keepMounted
          {...(wide && BOTH_SHOWN)}
          className={cn(
            'rounded-xl bg-card p-4 sm:p-6',
            wide &&
              tall &&
              'sticky top-[calc(var(--covered-top,0px)+1rem)] max-h-[calc(100dvh-var(--covered-top,0px)-var(--covered-bottom,0px)-2rem)] overflow-y-auto **:scroll-my-2 [&_:is(input,select,textarea)]:scroll-mt-16',
          )}
        >
          <ShowPlan value={showPlan}>
            <PlanPanel plan={plan} />
          </ShowPlan>
        </TabsContent>
        <TabsContent value="results" keepMounted {...(wide && BOTH_SHOWN)}>
          <ResultsPanel plan={plan} outcome={outcome} ref={results} />
        </TabsContent>
      </div>
    </Tabs>
  )
}
