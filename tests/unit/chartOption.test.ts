import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChartLegend } from '@/features/firelab/results/ChartLegend'
import { CHART_TOKENS, chartOption, STYLES, type ChartColors } from '@/features/firelab/results/chartOption'
import { chartView } from '@/features/firelab/services/chartView'
import { account, loan, member, plan, project, property } from './plans'

// Each color stands for itself, so that the option shows which token it took.
const COLORS = Object.fromEntries(Object.keys(CHART_TOKENS).map((name) => [name, name])) as ChartColors

const everything = plan(24, {
  accounts: [account('cash', 'cash', 1_000), account('work', '401k', 50_000), account('a', 'brokerage', 20_000)],
  properties: [property()],
  loans: [loan()],
})

const view = (input = everything) => chartView(input, project(input), 'today', '')!

type Series = {
  id: string
  stack?: string
  z?: number
  itemStyle?: { decal?: object }
  lineStyle: { color: string; type: unknown; width: number }
  markLine?: { data: { yAxis?: number; xAxis?: number; label: { formatter?: string; align?: string } }[] }
}

const series = (input = everything) =>
  chartOption(view(input), COLORS, { fontFamily: 'font', reducedMotion: false }).series as Series[]

const drawn = (input = everything) => series(input).filter((one) => !one.id.endsWith('Edge'))

describe('how the series are told apart', () => {
  it('has no two with the same fill pattern and line', () => {
    const looks = drawn().map(({ itemStyle, lineStyle }) =>
      JSON.stringify([itemStyle?.decal ?? null, lineStyle.type, lineStyle.width]),
    )

    expect(looks).toHaveLength(6)
    expect(new Set(looks).size).toBe(6)
  })

  it('has no two alike in the table that the legend draws from either', () => {
    const looks = Object.values(STYLES).map(({ area, dash, width }) => JSON.stringify([area?.pattern, dash, width]))

    expect(new Set(looks).size).toBe(looks.length)
  })

  it('stacks assets together and debts apart, with net worth in neither', () => {
    expect(drawn().map(({ id, stack }) => [id, stack])).toEqual([
      ['investments', 'assets'],
      ['retirement', 'assets'],
      ['cash', 'assets'],
      ['property', 'assets'],
      ['debts', 'debts'],
      ['netWorth', undefined],
    ])
  })

  it('draws net worth over a wider line in the color of the page, over every area', () => {
    const [edge, line] = series().slice(-2)

    expect(edge!.lineStyle).toMatchObject({ color: 'background', width: 6 })
    expect(line!.lineStyle).toMatchObject({ color: 'text', type: 'solid', width: 3 })
    expect(edge!.z).toBeGreaterThan(2)
    expect(line!.z).toBeGreaterThan(edge!.z!)
  })
})

describe('the lines across the plot', () => {
  const zeroLines = (input = everything) =>
    series(input).flatMap((one) => one.markLine?.data.filter((mark) => mark.yAxis === 0) ?? [])

  it('has a zero line only when there are debts', () => {
    expect(zeroLines()).toHaveLength(1)
    expect(zeroLines(plan(2, { accounts: [account('cash', 'cash', 1)] }))).toHaveLength(0)
  })

  it.each([
    ['1966-01', 'left'],
    ['1967-03', 'center'],
    ['1970-01', 'right'],
  ])('keeps the label of a mark inside the plot, born %s', (birthMonth, align) => {
    // Retiring at 61 and planning to 62: in January 2027, in March 2028 or in January 2031.
    const accounts = [account('cash', 'cash', 1)]
    const marked = series(plan(24, { accounts, members: [member(birthMonth, 61, 62)] })).at(-1)!.markLine!.data

    expect(marked.map((mark) => mark.label.formatter)).toContain('Retirement starts')
    expect(marked.map((mark) => mark.label.align)).toContain(align)
  })
})

describe('the legend', () => {
  const markup = renderToStaticMarkup(createElement(ChartLegend, { series: view().series }))

  it('names every series in order', () => {
    expect([...markup.matchAll(/<\/svg>([^<]+)<\/li>/g)].map((match) => match[1])).toEqual([
      'Investments',
      'Retirement accounts',
      'Cash',
      'Property',
      'Debts',
      'Net worth',
    ])
  })

  it('adds no style element or attribute, and hides each sample from screen readers', () => {
    expect(markup).not.toMatch(/<style|\sstyle=/)
    expect(markup.match(/<svg aria-hidden="true"/g)).toHaveLength(6)
    expect(markup).not.toMatch(/<button|<input|<a /)
  })
})
