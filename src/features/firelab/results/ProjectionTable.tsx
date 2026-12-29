import { cn } from 'cn'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import type { DollarMode } from '@/engines/projection/summary'
import type { Projection } from '@/engines/projection/simulate'
import { Skeleton } from '@/shared/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { useTall, useWide } from '@/shared/useWide'
import { tableView, type TableRow as Figures } from '../services/resultsView'

const COLUMNS = [
  ['netWorth', 'Net worth'],
  ['income', 'Income'],
  ['spending', 'Spending'],
  ['leftOver', 'Left over'],
  ['shortfall', 'Shortfall'],
  ['growth', 'Growth after fees'],
  ['cash', 'Cash'],
  ['investments', 'Investments'],
] as const

type Column = (typeof COLUMNS)[number]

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
      <TableHead scope="row" className={cn('sticky left-0 z-1 font-normal', surface)}>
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

export function ProjectionTable({ projection, mode }: { projection: Projection; mode: DollarMode }) {
  const view = useMemo(() => tableView(projection, mode), [projection, mode])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const wide = useWide()
  const tall = useTall()
  const fixed = wide && tall
  const heading = useId()
  const captions = useId()
  const columns = COLUMNS.filter(([key]) => view.hasShortfall || key !== 'shortfall')

  const toggle = (year: string) =>
    setOpen((years) => {
      const next = new Set(years)
      if (!next.delete(year)) next.add(year)
      return next
    })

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
              const rows = [<Row key={year.key} row={year} columns={columns} name={button} />]
              if (expanded) {
                for (const month of year.months) {
                  const name = <span className="pl-6 whitespace-nowrap">{month.label}</span>
                  rows.push(<Row key={month.key} row={month} columns={columns} name={name} />)
                }
              }
              return rows
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}

/** Stands where the table will be while the plan loads. */
export function TableSkeleton() {
  // Whether there is a shortfall is not known yet.
  const columns = COLUMNS.filter(([key]) => key !== 'shortfall')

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
