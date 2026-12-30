import type { ReactNode } from 'react'
import type { ChartSeries } from '../services/chartView'
import { STYLES, type Pattern, type SeriesStyle } from './chartOption'

const stripe = (x1: number, y1: number, x2: number, y2: number) => (
  <line key={`${x1} ${y1}`} x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-link" strokeWidth={2} />
)

const PATTERNS: Record<Pattern, ReactNode> = {
  none: null,
  dots: [6, 12, 18].flatMap((x) =>
    [5.5, 10.5].map((y) => <circle key={`${x} ${y}`} cx={x} cy={y} r={1.5} className="fill-link" />),
  ),
  diagonal: [-6, 2, 10, 18].map((x) => stripe(x, 2, x + 12, 14)),
  vertical: [6, 12, 18].map((x) => stripe(x, 1, x, 15)),
  horizontal: [6, 10].map((y) => stripe(1, y, 23, y)),
}

/** A small drawing of a series, made of shapes with classes and attributes only, as the security policy needs. */
function Sample({ area, dash, width }: SeriesStyle) {
  return (
    <svg aria-hidden="true" focusable="false" width={24} height={16} viewBox="0 0 24 16" className="shrink-0">
      {area ? (
        <>
          <rect x={1} y={1} width={22} height={14} className={area.sample} />
          {PATTERNS[area.pattern]}
          <rect
            x={1}
            y={1}
            width={22}
            height={14}
            className="fill-none stroke-link"
            strokeWidth={width}
            strokeDasharray={dash?.join(' ')}
          />
        </>
      ) : (
        <>
          <line x1={0} y1={8} x2={24} y2={8} className="stroke-background" strokeWidth={width * 2} />
          <line x1={0} y1={8} x2={24} y2={8} className="stroke-foreground" strokeWidth={width} />
        </>
      )}
    </svg>
  )
}

/** Names each series beside a sample of how it is drawn. It wraps, and it does not switch anything. */
export function ChartLegend({ series }: { series: readonly ChartSeries[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {series.map(({ type, name }) => (
        <li key={type} className="flex items-center gap-2">
          <Sample {...STYLES[type]} />
          {name}
        </li>
      ))}
    </ul>
  )
}
