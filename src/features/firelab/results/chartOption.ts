import type { LineSeriesOption } from 'echarts/charts'
import type {
  GridComponentOption,
  LegendComponentOption,
  MarkLineComponentOption,
  TooltipComponentOption,
} from 'echarts/components'
import type { ComposeOption } from 'echarts/core'
import type { ChartSeries, ChartView } from '../services/chartView'

export type ChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | LegendComponentOption | MarkLineComponentOption | TooltipComponentOption
>

/** The style token behind each color of the chart. The library reads colors, never CSS variables. */
export const CHART_TOKENS = {
  background: '--background',
  text: '--foreground',
  mutedText: '--muted-foreground',
  grid: '--border',
  tooltip: '--popover',
  investment: '--primary',
  cash: '--chart-cash',
  edge: '--link',
  warning: '--warning',
}

export type ChartColors = Record<keyof typeof CHART_TOKENS, string>

type Type = ChartSeries['type']

// Color is never the only difference: each type has its own line, and all but the first a pattern.
const STYLES: Record<Type, { fill: keyof ChartColors; line: 'solid' | 'dashed'; hatched: boolean }> = {
  investment: { fill: 'investment', line: 'solid', hatched: false },
  cash: { fill: 'cash', line: 'dashed', hatched: true },
}

/** Up to this many months, each one also gets a point, as one or two months would otherwise draw nothing. */
const POINTS_UP_TO = 12

const compactMoney = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
})

/** Built as elements with text only, as the security policy blocks styles written into HTML. */
function tooltipNode({ title, rows }: NonNullable<ReturnType<ChartView['tooltip']>>): HTMLElement {
  const element = (tag: string, className: string, text?: string) => {
    const made = document.createElement(tag)
    made.className = className
    if (text !== undefined) made.textContent = text
    return made
  }
  const box = element('div', 'flex flex-col gap-1 text-sm')
  box.append(element('p', 'font-semibold', title))
  for (const { label, value } of rows) {
    const line = element('p', 'flex justify-between gap-4')
    line.append(element('span', '', label), element('span', 'tabular-nums', value))
    box.append(line)
  }
  return box
}

/** The vertical lines for retirement and the first shortfall, each over a wider line in the page's color. */
function marks({ retirementIndex, shortfallIndex }: ChartView, colors: ChartColors) {
  const lines = [
    // The labels sit above the plot on two rows, so that they cannot overlap.
    { at: retirementIndex, text: 'Retirement', color: colors.text, type: 'dashed' as const, above: 24 },
    { at: shortfallIndex, text: '▲ Shortfall', color: colors.warning, type: 'solid' as const, above: 4 },
  ].flatMap((mark) => (mark.at === null ? [] : [{ ...mark, at: mark.at }]))

  return [
    ...lines.map(({ at }) => ({
      xAxis: at,
      lineStyle: { color: colors.background, type: 'solid' as const, width: 4 },
      label: { show: false },
    })),
    ...lines.map(({ at, text, color, type, above }) => ({
      xAxis: at,
      lineStyle: { color, type, width: 2 },
      label: { formatter: text, color, position: 'end' as const, distance: above },
    })),
  ]
}

export function chartOption(
  view: ChartView,
  colors: ChartColors,
  { fontFamily, reducedMotion }: { fontFamily: string; reducedMotion: boolean },
): ChartOption {
  const text = { fontFamily, fontSize: 14 }
  const months = view.monthLabels
  // With two or more Januaries the axis shows years. A shorter plan shows its months.
  const byYear = months.filter((label) => label.startsWith('Jan')).length > 1
  const fills = view.series.map(({ type }) => {
    const { fill, hatched } = STYLES[type]
    return {
      color: colors[fill],
      // Seen only on points, which would vanish into an area of their own color without it.
      borderColor: colors.edge,
      borderWidth: 2,
      decal: hatched
        ? {
            symbol: 'rect',
            color: colors.edge,
            dashArrayX: [1, 0],
            dashArrayY: [2, 6],
            rotation: Math.PI / 4,
          }
        : undefined,
    }
  })

  return {
    textStyle: text,
    animation: !reducedMotion,
    animationDuration: 200,
    animationDurationUpdate: 200,
    legend: {
      top: 0,
      left: 0,
      selectedMode: false,
      itemGap: 16,
      textStyle: { ...text, color: colors.text },
      data: view.series.map(({ type, name }) => ({
        name,
        icon: 'rect',
        itemStyle: { borderColor: colors.edge, borderWidth: 2, borderType: STYLES[type].line },
      })),
    },
    // The room above the plot holds the legend and the two rows of labels.
    grid: { top: 80, right: 44, bottom: 8, left: 8 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: months,
      axisLine: { lineStyle: { color: colors.grid } },
      axisTick: { show: false },
      axisLabel: {
        ...text,
        color: colors.mutedText,
        hideOverlap: true,
        // The first year stays, and a later label gives way to it.
        showMinLabel: true,
        padding: [0, 4],
        ...(byYear && {
          interval: (index: number) => months[index]!.startsWith('Jan'),
          formatter: (label: string) => label.slice(-4),
        }),
      },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: colors.grid } },
      axisLabel: { ...text, color: colors.mutedText, formatter: (value: number) => compactMoney.format(value) },
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      transitionDuration: reducedMotion ? 0 : 0.2,
      backgroundColor: colors.tooltip,
      borderColor: colors.grid,
      textStyle: { ...text, color: colors.text },
      axisPointer: { lineStyle: { color: colors.mutedText } },
      formatter: (items) => {
        const content = view.tooltip((Array.isArray(items) ? items[0]! : items).dataIndex)
        return content ? tooltipNode(content) : ''
      },
    },
    series: view.series.map(({ type, name, values }, index) => ({
      id: type,
      name,
      type: 'line',
      stack: 'net worth',
      data: values,
      symbol: months.length > POINTS_UP_TO ? 'none' : 'circle',
      symbolSize: 8,
      itemStyle: fills[index]!,
      areaStyle: { color: fills[index]!.color, opacity: 1 },
      lineStyle: { color: colors.edge, type: STYLES[type].line, width: 2 },
      // On the last series, which is drawn over the others.
      markLine:
        index === view.series.length - 1
          ? { silent: true, symbol: 'none', label: text, data: marks(view, colors) }
          : undefined,
    })),
  }
}
