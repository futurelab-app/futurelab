import { ArrowDown, ArrowUp } from 'lucide-react'
import { useContext, useEffect, useRef, useState } from 'react'
import type { PlanDoc } from '@/domain/plan'
import { leftoverSavings, moveContribution, setCashToKeep } from '@/domain/planEdits'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatAmount } from '@/shared/format'
import { moneyError } from '@/shared/inputs/errorText'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { parseMoney } from '@/shared/parse'
import { Button } from '@/shared/ui/button'
import { savingsOrderView, type SavingsOrderView } from '../services/contributionView'
import { changePlan, useReadOnly } from '../services/planEditor'
import { AutosaveField } from './AutosaveField'
import { OpenLeftOver } from './showPlan'
import type { ValueSpec } from './useAutosave'

const amountToKeep: ValueSpec<string> = {
  text: (plan) => formatAmount(plan.cashToKeep.value),
  stored: (plan) => String(plan.cashToKeep.value),
  check: (text) => {
    const parsed = parseMoney(text)
    return parsed.ok
      ? { ok: true, apply: (stored) => setCashToKeep(stored, parsed.value) }
      : { ok: false, error: moneyError('the amount to keep in cash', parsed.error) }
  },
  reset: (plan) => setCashToKeep(plan, null),
}

function AmountToKeep({ plan, keep }: { plan: PlanDoc; keep: SavingsOrderView['keep'] }) {
  const byDefault = plan.cashToKeep.source === 'default'

  return (
    <AutosaveField
      plan={plan}
      spec={amountToKeep}
      id="cashToKeep"
      label="Amount to keep in cash"
      helper={keep.helper}
      note={keep.note}
      badge={byDefault ? 'Default' : 'Your value'}
      canReset={!byDefault}
      quote={(saved) => `$${saved}`}
    >
      {(control) => <MoneyInput {...control} />}
    </AutosaveField>
  )
}

type Direction = 'up' | 'down'
const ARROWS = { up: ArrowUp, down: ArrowDown }

/** The savings from what is left, after the amount of cash to keep, which is filled first and cannot move. */
function FromRest({ plan, view }: { plan: PlanDoc; view: SavingsOrderView }) {
  const readOnly = useReadOnly()
  const [said, setSaid] = useState('')
  const [failed, setFailed] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const pressed = useRef<{ id: string; direction: Direction } | null>(null)
  const { fromRest } = view
  const order = fromRest.map(({ id }) => id).join(' ')

  // The row has moved by now. Focus stays on the pressed button, or goes to the other one at either end.
  useEffect(() => {
    const wanted = pressed.current
    if (!wanted) return
    pressed.current = null
    const buttons = [...list.current!.querySelectorAll<HTMLButtonElement>('button[data-saving]')].filter(
      (button) => button.dataset.saving === wanted.id && !button.disabled,
    )
    const same = buttons.find((button) => button.dataset.direction === wanted.direction)
    ;(same ?? buttons[0])?.focus()
  }, [order])

  async function move(id: string, name: string, direction: Direction) {
    pressed.current = { id, direction }
    setFailed(false)
    let place = ''
    const result = await changePlan((latest) => {
      const next = moveContribution(latest, id, direction)
      const moved = leftoverSavings(next)
      const at = moved.findIndex((saving) => saving.id === id)
      // The amount to keep in cash is the first of the list. Another tab may have removed the saving.
      place = at === -1 ? '' : `${name} is now ${at + 2} of ${moved.length + 1}.`
      return next
    })
    if (result.ok) {
      setSaid(place)
    } else {
      pressed.current = null
      setFailed(true)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">From what is left, in this order</h3>
      <ol ref={list} className="flex list-decimal flex-col gap-4 pl-5">
        <li>
          <AmountToKeep plan={plan} keep={view.keep} />
        </li>
        {fromRest.map(({ id, name, amount }, index) => (
          <li key={id}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 wrap-anywhere">
                {name}: {amount}
              </p>
              {fromRest.length > 1 && (
                <div className="flex shrink-0 gap-1">
                  {(['up', 'down'] as const).map((direction) => {
                    const Arrow = ARROWS[direction]
                    return (
                      <Button
                        key={direction}
                        type="button"
                        variant="outline"
                        size="icon"
                        className="pointer-coarse:size-11"
                        aria-label={`Move ${name} ${direction}`}
                        data-saving={id}
                        data-direction={direction}
                        disabled={readOnly || index === (direction === 'up' ? 0 : fromRest.length - 1)}
                        onClick={() => void move(id, name, direction)}
                      >
                        <Arrow aria-hidden="true" />
                      </Button>
                    )
                  })}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {failed && <ErrorNotice>The order was not saved. Try again.</ErrorNotice>}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  )
}

/** Where new money goes: from pay first, then from what is left, then the place for the rest. */
export function SavingsOrder({ plan }: { plan: PlanDoc }) {
  const view = savingsOrderView(plan)
  const readOnly = useReadOnly()
  const openLeftOver = useContext(OpenLeftOver)
  if (!view) return null

  return (
    <section aria-labelledby="savings-order" className="flex flex-col gap-4">
      <h2 id="savings-order">Savings order</h2>
      <p className="text-sm text-muted-foreground">Edit an account to change how much you add.</p>
      <div className="flex flex-col gap-4 text-sm">
        {view.fromPay.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">Out of your paycheck, before spending</h3>
            <ul className="flex flex-col gap-1">
              {view.fromPay.map(({ id, name, amount }) => (
                <li key={id} className="wrap-anywhere">
                  {name}: {amount}
                </li>
              ))}
            </ul>
            {view.payTotal && <p>{view.payTotal}</p>}
            {view.overPay && <p>Your paycheck savings add up to more than your salary.</p>}
          </div>
        )}
        <FromRest plan={plan} view={view} />
        <div className="flex flex-col items-start gap-2">
          <h3 id="savings-rest" className="font-medium">
            Then, anything still left
          </h3>
          <p id="savings-rest-place" className="max-w-full wrap-anywhere">
            {view.rest}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={readOnly}
            aria-describedby="savings-rest savings-rest-place"
            onClick={openLeftOver}
          >
            {plan.leftover ? 'Change' : 'Choose'}
          </Button>
        </div>
      </div>
    </section>
  )
}
