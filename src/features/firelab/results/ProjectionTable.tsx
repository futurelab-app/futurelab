import { cn } from 'cn'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { useId, useMemo, useRef, useState } from 'react'
import { toMonthIndex } from '@/domain/months'
import type { PlanDoc } from '@/domain/plan'
import type { DollarMode } from '@/engines/projection/summary'
import type { Projection } from '@/engines/projection/simulate'
import { formatMonth } from '@/shared/format'
import { Skeleton } from '@/shared/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { useTall, useWide } from '@/shared/useWide'
import { tableView, type Column as Key, type TableRow as Figures, type TableView } from '../services/resultsView'
import { BreakdownDialog, type Span } from './BreakdownDialog'

const COLUMNS = [
  ['netWorth', 'Net worth'],
  ['income', 'Income'],
  ['spending', 'Spending'],
  ['loanPayments', 'Loan payments'],
  ['saved', 'You saved'],
  ['match', 'Employer adds'],
  ['leftOver', 'Left over'],
  ['shortfall', 'Shortfall'],
  ['growth', 'Growth after fees'],
  ['cash', 'Cash'],
  ['investments', 'Investments'],
  ['retirement', 'Retirement accounts'],
  ['property', 'Property'],
  ['owed', 'Owed'],
] as const satisfies readonly (readonly [Key, string])[]

type Column = (typeof COLUMNS)[number]

// Columns that only some plans have, which cannot be known while the plan loads.
const SOME_PLANS: readonly Key[] = ['loanPayments', 'saved', 'match', 'shortfall', 'retirement', 'property', 'owed']

/** The header row. In a region of a fixed height it stays at the top while the rows scroll under it. */
function Header({ columns, fixed }: { columns: readonly Column[]; fixed?: boolean }) {
  const cell = cn('h-10 bg-muted whitespace-nowrap', fixed && 'sticky top-0 z-10')

  return (
    <TableHeader>
      <TableRow>
        <TableHead scope="col" className={cn(cell, 'sticky left-0', fixed && 'z-20')}>
          Year
        </TableHead>
        {columns.map(([key, title]) => (
          <TableHead key={key} scope="col" className={cn(cell, 'text-right')}>
            {title}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  )
}

/** A year or a month: its name in the first column, which stays in view, and then its figures. */
function Row({ row, columns, name }: { row: Figures; columns: readonly Column[]; name: React.ReactNode }) {
  const surface = row.shortfall === null ? 'bg-background' : 'bg-warning-surface'

  return (
    <TableRow className={surface}>
      {/* Named for itself, so that the buttons in it do not become part of every cell's row header. */}
      <TableHead
        scope="row"
        aria-label={row.detail === null ? row.label : `${row.label} ${row.detail}`}
        className={cn('sticky left-0 z-1 font-normal', surface)}
      >
        {name}
      </TableHead>
      {columns.map(([key]) => (
        <TableCell key={key}>
          {key !== 'shortfall' ? (
            row[key]
          ) : row.shortfall === null ? (
            <>
              <span aria-hidden="true">–</span>
              <span className="sr-only">none</span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1">
              <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
              {row.shortfall}
            </span>
          )}
        </TableCell>
      ))}
    </TableRow>
  )
}

type Unit = 'month' | 'year'

/** What the breakdown can show: every year and every month of the table, in order. */
function spansOf({ years }: TableView): Record<Unit, Span[]> {
  return {
    year: years.map(({ key, label, months }) => ({
      key,
      title: label,
      from: toMonthIndex(months[0]!.key),
      to: toMonthIndex(months.at(-1)!.key),
    })),
    month: years.flatMap(({ months }) =>
      months.map(({ key }) => {
        const month = toMonthIndex(key)
        return { key, title: formatMonth(month), from: month, to: month }
      }),
    ),
  }
}

type Props = { plan: PlanDoc; projection: Projection; mode: DollarMode }

export function ProjectionTable({ plan, projection, mode }: Props) {
  const view = useMemo(() => tableView(projection, mode), [projection, mode])
  const spans = useMemo(() => spansOf(view), [view])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [breakdown, setBreakdown] = useState<{ unit: Unit; key: string; open: boolean } | null>(null)
  const detailButtons = useRef(new Map<string, HTMLButtonElement>())
  const wide = useWide()
  const tall = useTall()
  const fixed = wide && tall
  const heading = useId()
  const captions = useId()
  const columns = COLUMNS.filter(([key]) => view.shows[key])

  const toggle = (year: string) =>
    setOpen((years) => {
      const next = new Set(years)
      if (!next.delete(year)) next.add(year)
      return next
    })

  const rows = breakdown ? spans[breakdown.unit] : []
  const shown = rows.findIndex((span) => span.key === breakdown?.key)
  // A plan replaced in another tab may no longer have the row on show.
  if (breakdown && shown === -1) setBreakdown(null)

  const detailsButton = (unit: Unit, key: string, label: string, text: string, className: string) => (
    <button
      type="button"
      ref={(button) => {
        if (!button) return
        detailButtons.current.set(key, button)
        return () => void detailButtons.current.delete(key)
      }}
      aria-label={`Details for ${label}`}
      onClick={() => setBreakdown({ unit, key, open: true })}
      className={cn('min-h-6 rounded-md text-left text-link underline underline-offset-4', className)}
    >
      {text}
    </button>
  )

  function closeBreakdown() {
    if (!breakdown) return
    // Focus goes to the row last shown, so its year has to be open.
    if (breakdown.unit === 'month') setOpen((years) => new Set(years).add(breakdown.key.slice(0, 4)))
    setBreakdown({ ...breakdown, open: false })
  }

  /** The button of the row shown last. The dialog focuses it without scrolling, so it is brought into view first. */
  function returnFocus() {
    const button = detailButtons.current.get(breakdown?.key ?? '')
    button?.scrollIntoView({ block: 'nearest' })
    return button ?? true
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 id={heading}>{view.heading}</h2>
        <div id={captions} className="flex flex-col gap-1 text-sm text-muted-foreground">
          {view.captions.map((caption) => (
            <p key={caption}>{caption}</p>
          ))}
        </div>
      </div>
      <div
        role="region"
        aria-labelledby={heading}
        aria-describedby={captions}
        tabIndex={0}
        // Positioned, so that the text for screen readers cannot widen the page. Isolated, so that the sticky cells
        // never lie over what stays at an edge of the window. The scroll padding is the height of the header, so that a
        // year focused under it is brought out.
        className={cn('relative isolate overflow-x-auto', fixed && 'max-h-160 scroll-pt-10 overflow-y-auto')}
      >
        <Table>
          <Header columns={columns} fixed={fixed} />
          <TableBody>
            {view.years.flatMap((year) => {
              const expanded = open.has(year.key)
              // A year that is not full ends in how many months it has, in brackets.
              const [span, count] = year.label.split(/(?=\()/)
              const button = (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggle(year.key)}
                  className="flex items-start gap-1 rounded-md text-left"
                >
                  <ChevronRight aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', expanded && 'rotate-90')} />
                  <span className="flex flex-col">
                    {/* Narrow enough that a long span of months wraps, and the count keeps to a line of its own. */}
                    <span className="w-max max-w-32 font-semibold">
                      {span}
                      {count && <span className="block whitespace-nowrap">{count}</span>}
                    </span>
                    <span className="text-muted-foreground">{year.detail}</span>
                  </span>
                </button>
              )
              const name = (
                <div className="flex flex-col items-start">
                  {button}
                  {detailsButton('year', year.key, year.key, 'Details', 'ml-5')}
                </div>
              )
              const rows = [<Row key={year.key} row={year} columns={columns} name={name} />]
              if (expanded) {
                for (const month of year.months) {
                  const name = detailsButton('month', month.key, month.label, month.label, 'ml-6 whitespace-nowrap')
                  rows.push(<Row key={month.key} row={month} columns={columns} name={name} />)
                }
              }
              return rows
            })}
          </TableBody>
        </Table>
      </div>
      {breakdown && shown !== -1 && (
        <BreakdownDialog
          plan={plan}
          mode={mode}
          unit={breakdown.unit}
          span={rows[shown]!}
          previous={rows[shown - 1]}
          next={rows[shown + 1]}
          open={breakdown.open}
          onStep={({ key }) => setBreakdown({ ...breakdown, key })}
          onClose={closeBreakdown}
          onClosed={() => setBreakdown(null)}
          finalFocus={returnFocus}
        />
      )}
    </section>
  )
}

/** Stands where the table will be while the plan loads. */
export function TableSkeleton() {
  const columns = COLUMNS.filter(([key]) => !SOME_PLANS.includes(key))

  return (
    <div className="relative isolate overflow-x-auto">
      <Table>
        <Header columns={columns} />
        <TableBody>
          {[1, 2, 3, 4, 5, 6].map((row) => (
            <TableRow key={row}>
              <TableCell colSpan={columns.length + 1}>
                <Skeleton className="h-5" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
