import { cn } from 'cn'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { PlanDoc } from '@/domain/plan'
import { useHasDraft } from '@/shared/drafts'
import { StickySlot, useSkipLink } from '@/shared/ShellSlots'
import { Skeleton } from '@/shared/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { useTall, useWide } from '@/shared/useWide'
import { PlanPanel, PlanSkeleton } from './plan/PlanPanel'
import { OpenLeftOver, ShowPlan } from './plan/showPlan'
import { preloadChart } from './results/ChartSection'
import { CompactVerdict } from './results/CompactVerdict'
import type { LeftOverHandle } from './results/LeftOverChoice'
import { ResultsPanel, ResultsSkeleton } from './results/ResultsPanel'
import { usePlanGeneration } from './services/planEditor'
import { usePlan, useProjection } from './services/planning'
import { StarterForm, type Creation } from './starter/StarterForm'
import { stopStartingOver, useStartingOver } from './startOver'

/** Runs `then` once no dialog is on screen, which would otherwise keep the focus. Returns a way to give up. */
function onceNoDialogIsOpen(then: () => void): () => void {
  let cancelled = false
  const observer = new MutationObserver(() => check())
  function check() {
    if (document.querySelector('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')) return
    observer.disconnect()
    // Outside React's own work, so that `then` can flush.
    queueMicrotask(() => !cancelled && then())
  }
  observer.observe(document.body, { childList: true, subtree: true })
  check()
  return () => {
    cancelled = true
    observer.disconnect()
  }
}

type Props = {
  starterActions?: ReactNode
  /** Shown with a plan whose owner has not been through the first questions in this visit. */
  explanation?: ReactNode
  /** The first questions have been left for a plan, and the facts about the data were above them. */
  onExplained?(): void
}

export function FirelabPage({ starterActions, explanation, onExplained }: Props) {
  const state = usePlan()
  const startingOver = useStartingOver()
  const hasDraft = useHasDraft()
  const generation = usePlanGeneration()
  // The replacement that the results were last shown for.
  const shownFor = useRef(generation)
  // The generation the starter form came on screen in, or null while it is not there.
  const [starterSince, setStarterSince] = useState<number | null>(null)
  const [creation, setCreation] = useState<Creation>('none')
  const [formWasShown, setFormWasShown] = useState(false)
  // Whether the person left the first questions to keep the plan they had.
  const [kept, setKept] = useState(false)

  // Once, on the starter form too: a first visit can go offline before there is a plan to draw.
  useEffect(() => preloadChart(), [])

  // A plan that this tab did not create or restore leaves a filled form in place, so that what was typed can be copied.
  const showStarter = state.status === 'none' || (starterSince === generation && hasDraft && creation !== 'created')
  if (state.status !== 'loading' && showStarter !== (starterSince !== null)) {
    setStarterSince(showStarter ? generation : null)
    if (showStarter) setCreation('none')
  }

  const replaceable = !showStarter && startingOver && state.status === 'ready' ? state.plan : null
  const formShown = replaceable !== null || (showStarter && state.status !== 'loading')
  if (formShown && !formWasShown) setFormWasShown(true)
  const leftForm = formWasShown && !formShown && state.status === 'ready'

  useEffect(() => {
    if (leftForm) onExplained?.()
  }, [leftForm, onExplained])

  // With the data deleted there is no plan to start over from, and the next one must not open under the questions.
  useEffect(() => {
    if (state.status === 'none') stopStartingOver()
  }, [state.status])

  function keepPlan() {
    setKept(true)
    stopStartingOver()
  }

  if (state.status !== 'loading' && showStarter) {
    const createdElsewhere = state.status === 'ready' && creation === 'none'
    return (
      <StarterForm key="first" createdElsewhere={createdElsewhere} onCreation={setCreation} actions={starterActions} />
    )
  }
  if (replaceable) return <StarterForm key="over" over={{ plan: replaceable, onKeep: keepPlan }} />
  if (state.status === 'ready') {
    return (
      <>
        <PlanAndResults plan={state.plan} created={creation === 'created' || kept} shownFor={shownFor} />
        {!formWasShown && explanation}
      </>
    )
  }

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

type PlanAndResultsProps = { plan: PlanDoc; created: boolean; shownFor: RefObject<number> }

function PlanAndResults({ plan, created, shownFor }: PlanAndResultsProps) {
  const outcome = useProjection(plan)
  const generation = usePlanGeneration()
  const wide = useWide()
  const tall = useTall()
  const [tab, setTab] = useState<Tab>('results')
  const results = useRef<HTMLDivElement>(null)
  const leftOver = useRef<LeftOverHandle>(null)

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
  const openLeftOver = useCallback(() => {
    flushSync(() => setTab('results'))
    leftOver.current?.open()
  }, [])

  // Straight after the first questions, when the results are already the selected side.
  useEffect(() => {
    if (created) focusResults()
  }, [created])

  const show = useRef(showResults)
  useEffect(() => {
    show.current = showResults
  })

  // Every replacement of the plan ends at the verdict, whichever screen it was started from.
  useEffect(() => {
    if (generation === shownFor.current) return
    return onceNoDialogIsOpen(() => {
      shownFor.current = generation
      show.current()
    })
  }, [generation, shownFor])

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
            <OpenLeftOver value={openLeftOver}>
              <PlanPanel key={generation} plan={plan} />
            </OpenLeftOver>
          </ShowPlan>
        </TabsContent>
        <TabsContent value="results" keepMounted {...(wide && BOTH_SHOWN)}>
          <OpenLeftOver value={openLeftOver}>
            <ResultsPanel plan={plan} outcome={outcome} ref={results} leftOverRef={leftOver} />
          </OpenLeftOver>
        </TabsContent>
      </div>
    </Tabs>
  )
}
