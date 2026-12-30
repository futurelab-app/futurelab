import { cn } from 'cn'
import { useId, useMemo, useRef, type ReactNode } from 'react'
import { ageAt, toMonthIndex } from '@/domain/months'
import type { PlanDoc } from '@/domain/plan'
import type { DollarMode } from '@/engines/projection/summary'
import { formatCents } from '@/shared/format'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import { breakdownView, type Block, type Line } from '../services/breakdownView'
import { age } from '../services/resultsView'

/** The months of a row of the table, under the name the breakdown gives them. */
export type Span = { key: string; title: string; from: number; to: number }

type Props = {
  plan: PlanDoc
  mode: DollarMode
  unit: 'month' | 'year'
  span: Span
  /** The rows before and after, when the plan has them. */
  previous: Span | undefined
  next: Span | undefined
  open: boolean
  onStep(span: Span): void
  onClose(): void
  onClosed(): void
  finalFocus(): HTMLElement | boolean
}

const signed = (cents: number) => `${cents > 0 ? '+' : ''}${formatCents(cents)}`

/** A label that wraps beside an amount that never breaks. */
function Amount({ label, text, strong }: { label: string; text: string; strong?: boolean }) {
  return (
    <li className={cn('flex flex-wrap justify-between gap-x-4', strong && 'font-semibold')}>
      <span className="min-w-0 grow basis-32">{label}</span>
      <span className="ml-auto whitespace-nowrap tabular-nums">{text}</span>
    </li>
  )
}

const movements = (lines: Line[]) =>
  lines.map((line, index) => <Amount key={index} label={line.label} text={signed(line.cents)} />)

const balance = (line: Line, strong?: boolean) => (
  <Amount label={line.label} text={formatCents(line.cents)} strong={strong} />
)

function Group({ title, lines }: { title: string; lines: Line[] }) {
  if (!lines.length) return null
  return (
    <li>
      {title}
      <ul className="flex flex-col gap-1 pl-4">{movements(lines)}</ul>
    </li>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

function BalanceBlock({ block }: { block: Block }) {
  const id = useId()

  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1">
      <h4 id={id} className="text-sm font-semibold">
        {block.name}
      </h4>
      {'text' in block ? (
        <p>{block.text}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {balance(block.start)}
            {movements(block.lines)}
            {balance(block.end)}
          </ul>
          {block.notes.map((note) => (
            <p key={note} className="text-sm text-muted-foreground">
              {note}
            </p>
          ))}
        </>
      )}
    </div>
  )
}

export function BreakdownDialog(props: Props) {
  const { plan, mode, unit, span, previous, next } = props
  const title = useRef<HTMLHeadingElement>(null)
  const view = useMemo(() => breakdownView(plan, { from: span.from, to: span.to, mode }), [plan, span, mode])
  if (!view) return null
  const { netWorth, moved, balances } = view
  // The age at the end of the row, as the table says it.
  const years = ageAt(toMonthIndex(plan.members[0]!.birthMonth), span.to)

  const step = (to: Span | undefined, label: string) => (
    <Button variant="outline" disabled={!to} focusableWhenDisabled onClick={() => to && props.onStep(to)}>
      {label} {unit}
    </Button>
  )

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !open && props.onClose()}
      onOpenChangeComplete={(open) => !open && props.onClosed()}
    >
      <DialogContent className="sm:max-w-lg" showCloseButton={false} initialFocus={title} finalFocus={props.finalFocus}>
        <div className="flex flex-col gap-1">
          {/* Announces the new title when another month or year is stepped to. */}
          <DialogTitle ref={title} tabIndex={-1} aria-live="polite" className="rounded-md">
            {span.title}
          </DialogTitle>
          <DialogDescription>
            {age(years)} · Before tax · {mode === 'today' ? "Today's" : 'Future'} dollars
          </DialogDescription>
        </div>

        <Part title="Net worth">
          <ul className="flex flex-col gap-1">
            {balance(netWorth.start)}
            <Group title="Money in" lines={netWorth.moneyIn} />
            <Group title="Money out" lines={netWorth.moneyOut} />
            {netWorth.remainder && movements([netWorth.remainder])}
            {balance(netWorth.end, true)}
          </ul>
          <p className="text-sm text-muted-foreground">Taxes are not modeled yet. They will make this look worse.</p>
        </Part>

        {moved.length > 0 && (
          <Part title="Moved between your accounts">
            <p className="text-sm text-muted-foreground">This does not change net worth.</p>
            <ul className="flex flex-col gap-1">
              {moved.map((line, index) => (
                <Amount key={index} label={line.label} text={formatCents(line.cents)} />
              ))}
            </ul>
          </Part>
        )}

        <Part title="Balances one by one">
          <div className="flex flex-col gap-4">
            {balances.map((block, index) => (
              <BalanceBlock key={index} block={block} />
            ))}
          </div>
        </Part>

        <div className="flex flex-wrap gap-2 sm:justify-end">
          {step(previous, 'Previous')}
          {step(next, 'Next')}
          <DialogClose render={<Button variant="outline" />}>Close breakdown</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
