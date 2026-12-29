import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { init, use as register, type EChartsType } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'
import type { ChartView } from '../services/chartView'
import { CHART_TOKENS, chartOption, type ChartColors } from './chartOption'

register([LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, CanvasRenderer])

function draw(chart: EChartsType, view: ChartView) {
  // Read from the root, where the tokens are set: WebKit can give old values for an element in a hidden tab.
  const style = getComputedStyle(document.documentElement)
  const colors = Object.fromEntries(
    Object.entries(CHART_TOKENS).map(([name, token]) => [name, style.getPropertyValue(token).trim()]),
  ) as ChartColors
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const { fontFamily } = getComputedStyle(document.body)
  chart.setOption(chartOption(view, colors, { fontFamily, reducedMotion }), {
    // Series that stay are moved to their new values, and others are removed.
    replaceMerge: ['series'],
  })
}

export function ProjectionChart({ view }: { view: ChartView }) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<EChartsType>(null)

  useEffect(() => {
    const element = box.current!
    const made = init(element)
    chart.current = made
    // Also when a hidden tab is opened, which gives the box its size.
    const resized = new ResizeObserver(() => made.resize())
    resized.observe(element)
    return () => {
      resized.disconnect()
      made.dispose()
    }
  }, [])

  useEffect(() => {
    const current = chart.current!
    const redraw = () => draw(current, view)
    redraw()
    // The colors are read again when the theme changes.
    const themed = new MutationObserver(redraw)
    themed.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    return () => themed.disconnect()
  }, [view])

  return <div ref={box} role="img" aria-label={view.ariaLabel} className="size-full" />
}
