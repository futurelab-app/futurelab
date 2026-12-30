import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react'
import type { PlanDoc } from '@/domain/plan'
import type { Projection } from '@/engines/projection/simulate'
import type { DollarMode } from '@/engines/projection/summary'
import { reloadUnlessDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Button } from '@/shared/ui/button'
import { Empty, EmptyTitle } from '@/shared/ui/empty'
import { Skeleton } from '@/shared/ui/skeleton'
import { chartHeading, chartView } from '../services/chartView'
import { ChartLegend } from './ChartLegend'

// Loaded on demand, so that the charting library does not hold up the first screen.
const loadChart = () => import('./ProjectionChart')
const ProjectionChart = lazy(() => loadChart().then((module) => ({ default: module.ProjectionChart })))

/** Fetches the chart's code ahead of need, as a first visit has no offline copy to take it from. */
// Kept here, so that there is one import of the chart.
// eslint-disable-next-line react-refresh/only-export-components
export function preloadChart(): void {
  // A failure is shown where the chart belongs, once there is a plan to draw.
  loadChart().catch(() => {})
}

/** A box of one height for every state, so that the page does not jump between them. */
function Box({ children }: { children: ReactNode }) {
  // Isolated, so that the tooltip never lies over what stays at an edge of the window.
  return <div className="relative isolate h-64 sm:h-80">{children}</div>
}

/** Catches a chart that cannot be loaded or drawn, so that the rest of the results stays. */
class ChartBoundary extends Component<{ legend: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) {
      return (
        <>
          {this.props.legend}
          <Box>{this.props.children}</Box>
        </>
      )
    }
    return (
      <Box>
        <div className="flex h-full flex-col items-start justify-center gap-4">
          <ErrorNotice>The chart couldn't load. The table below has the same figures.</ErrorNotice>
          <Button variant="outline" onClick={reloadUnlessDraft}>
            Reload
          </Button>
        </div>
      </Box>
    )
  }
}

function Frame({ mode, children }: { mode: DollarMode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2>{chartHeading(mode)}</h2>
      {children}
    </section>
  )
}

type Props = { plan: PlanDoc; projection: Projection; mode: DollarMode; verdict: string }

export function ChartSection({ plan, projection, mode, verdict }: Props) {
  const view = useMemo(() => chartView(plan, projection, mode, verdict), [plan, projection, mode, verdict])

  return (
    <Frame mode={mode}>
      {view ? (
        <ChartBoundary legend={<ChartLegend series={view.series} />}>
          <Suspense fallback={<Skeleton className="h-full" />}>
            <ProjectionChart view={view} />
          </Suspense>
        </ChartBoundary>
      ) : (
        <Box>
          <Empty className="h-full bg-card">
            <EmptyTitle>Nothing to chart yet</EmptyTitle>
          </Empty>
        </Box>
      )}
    </Frame>
  )
}

/** Stands where the chart will be while the plan loads. */
export function ChartSkeleton({ mode }: { mode: DollarMode }) {
  return (
    <Frame mode={mode}>
      <Box>
        <Skeleton className="h-full" />
      </Box>
    </Frame>
  )
}
