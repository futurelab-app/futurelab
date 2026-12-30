import type { LineSeriesOption } from 'echarts/charts'
import type { GridComponentOption, MarkLineComponentOption, TooltipComponentOption } from 'echarts/components'
import type { ComposeOption } from 'echarts/core'
import type { ChartView, SeriesType } from '../services/chartView'

export type ChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | MarkLineComponentOption | TooltipComponentOption
>

/** The style token behind each color of the chart. The library reads colors, never CSS variables. */
export const CHART_TOKENS = {
  background: '--background',
  text: '--foreground',
  mutedText: '--muted-foreground',
  grid: '--border',
  tooltip: '--popover',
  investment: '--primary',
  retirement: '--chart-retirement',
  cash: '--chart-cash',
  property: '--chart-property',
  debt: '--chart-debt',
  edge: '--link',
  warning: '--warning',
}

export type ChartColors = Record<keyof typeof CHART_TOKENS, string>

export type Pattern = 'none' | 'dots' | 'diagonal' | 'vertical' | 'horizontal'

export type SeriesStyle = {
  /** Null for a line with no area under it. */
  area: {
    fill: keyof ChartColors
    /** The class that gives the legend's sample the same fill. */
    sample: string
    pattern: Pattern
    stack: 'assets' | 'debts'
  } | null
  /** Lengths of line and gap, or null for a solid line. */
  dash: number[] | null
  width: number
}

/** One table for the plot and the legend. Color is never the only difference: pattern or line differs too. */
export const STYLES: Record<SeriesType, SeriesStyle> = {
  investments: {
    area: { fill: 'investment', sample: 'fill-primary', pattern: 'none', stack: 'assets' },
    dash: null,
    width: 2,
  },
  retirement: {
    area: { fill: 'retirement', sample: 'fill-chart-retirement', pattern: 'dots', stack: 'assets' },
    dash: [8, 4, 2, 4],
    width: 2,
  },
  cash: {
    area: { fill: 'cash', sample: 'fill-chart-cash', pattern: 'diagonal', stack: 'assets' },
    dash: [6, 4],
    width: 2,
  },
  property: {
    area: { fill: 'property', sample: 'fill-chart-property', pattern: 'vertical', stack: 'assets' },
    dash: [2, 3],
    width: 2,
  },
  debts: {
    area: { fill: 'debt', sample: 'fill-chart-debt', pattern: 'horizontal', stack: 'debts' },
    dash: null,
    width: 2,
  },
  netWorth: { area: null, dash: null, width: 3 },
}

const stripes = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 6] }

const DECALS = {
  none: undefined,
  dots: { symbol: 'circle', dashArrayX: [3, 5], dashArrayY: [3, 5] },
  diagonal: { ...stripes, rotation: Math.PI / 4 },
  vertical: { ...stripes, rotation: Math.PI / 2 },
  horizontal: stripes,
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

/** A label near a side of the plot runs inwards from its line, so that it is not cut off. */
const labelAlign = (share: number): 'left' | 'center' | 'right' =>
  share < 0.3 ? 'left' : share > 0.7 ? 'right' : 'center'

/** The vertical lines for retirement and the first shortfall, each over a wider line in the page's color. */
function marks({ retirementIndex, shortfallIndex, monthLabels }: ChartView, colors: ChartColors) {
  const lines = [
    // The labels sit above the plot on two rows, so that they cannot overlap.
    { at: retirementIndex, text: 'Retirement starts', color: colors.text, type: 'dashed' as const, above: 24 },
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
      label: {
        formatter: text,
        color,
        position: 'end' as const,
        distance: above,
        align: labelAlign(at / Math.max(monthLabels.length - 1, 1)),
      },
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
  const symbol = months.length > POINTS_UP_TO ? 'none' : 'circle'
  const series = view.series.flatMap(({ type, name, values }): LineSeriesOption[] => {
    const { area, dash, width } = STYLES[type]
    const line = { id: type, name, type: 'line' as const, data: values, symbol, symbolSize: 8 }
    const lineStyle = { type: dash ?? ('solid' as const), width }

    if (!area) {
      return [
        // A wider line in the page's color, so that the line over it stands out from every area.
        {
          ...line,
          id: `${type}Edge`,
          symbol: 'none',
          silent: true,
          z: 3,
          lineStyle: { color: colors.background, type: 'solid', width: width * 2 },
        },
        {
          ...line,
          z: 4,
          // Smaller than a point of an area, so that the ring of the one under it shows.
          symbolSize: 6,
          itemStyle: { color: colors.text },
          lineStyle: { ...lineStyle, color: colors.text },
          markLine: { silent: true, symbol: 'none', label: text, data: marks(view, colors) },
        },
      ]
    }

    const decal = DECALS[area.pattern]
    return [
      {
        ...line,
        stack: area.stack,
        itemStyle: {
          color: colors[area.fill],
          // Seen only on points, which would vanish into an area of their own color without it.
          borderColor: colors.edge,
          borderWidth: 2,
          decal: decal && { ...decal, color: colors.edge },
        },
        areaStyle: { color: colors[area.fill], opacity: 1 },
        lineStyle: { ...lineStyle, color: colors.edge },
        // The zero line, which bounds the pale area of what is owed from above.
        markLine:
          type === 'debts'
            ? {
                z: 2.5,
                silent: true,
                symbol: 'none',
                label: { show: false },
                data: [{ yAxis: 0, lineStyle: { color: colors.edge, type: 'solid', width: 2 } }],
              }
            : undefined,
      },
    ]
  })

  return {
    textStyle: text,
    animation: !reducedMotion,
    animationDuration: 200,
    animationDurationUpdate: 200,
    // The room above the plot holds the two rows of labels.
    grid: { top: 48, right: 44, bottom: 8, left: 8 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: months,
      // At the bottom of the plot also when debts reach below zero.
      axisLine: { onZero: false, lineStyle: { color: colors.grid } },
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
    series,
  }
}
