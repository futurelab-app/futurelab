import { CircleAlert } from 'lucide-react'
import { useContext, useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { flushSync } from 'react-dom'
import type { LeftoverChoice, PlanDoc } from '@/domain/plan'
import { leftoverAccount, setLeftover } from '@/domain/planEdits'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { FormField } from '@/shared/inputs/FormField'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'
import { ChoiceList } from '../plan/Choices'
import { OpenLeftOver } from '../plan/showPlan'
import type { LeftOverView } from '../services/leftOverView'
import { changePlan, useReadOnly } from '../services/planEditor'

export type LeftOverHandle = {
  /** Shows the card with the current choice and moves focus to it. */
  open(): void
}

type Picked = { to: '' | 'cash' | 'account'; accountId: string }

function savedChoice(plan: PlanDoc): Picked {
  const account = leftoverAccount(plan)
  if (account) return { to: 'account', accountId: account.id }
  return { to: plan.leftover ? 'cash' : '', accountId: '' }
}

type Props = { plan: PlanDoc; view: LeftOverView; ref?: Ref<LeftOverHandle> }

/** Asks where leftover money goes, and once that is chosen says what happens to it. */
export function LeftOverChoice({ plan, view, ref }: Props) {
  const readOnly = useReadOnly()
  const openLeftOver = useContext(OpenLeftOver)
  const [open, setOpen] = useState(false)
  // Null until something is picked, so that the card shows the saved choice.
  const [picked, setPicked] = useState<Picked | null>(null)
  const [error, setError] = useState<'to' | 'account' | null>(null)
  const [failed, setFailed] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const radios = useRef<HTMLElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  const change = useRef<HTMLButtonElement>(null)
  // The card goes away with the button that was pressed, so focus then moves to "Change".
  const focusChange = useRef(false)

  const saved = savedChoice(plan)
  const value = picked ?? saved
  const account = view.accounts.find(({ id }) => id === value.accountId)
  const dirty =
    picked !== null && (picked.to !== saved.to || (picked.to === 'account' && picked.accountId !== saved.accountId))
  const card = !readOnly && (open || dirty || view.state === 'ask')

  useImperativeHandle(
    ref,
    () => ({
      open() {
        flushSync(() => setOpen(true))
        heading.current?.focus()
      },
    }),
    [],
  )
  useDraft(!readOnly && dirty, openLeftOver)
  useEffect(() => {
    if (card || !focusChange.current) return
    focusChange.current = false
    change.current?.focus()
  })

  function pick(next: Picked) {
    setPicked(next)
    setError(null)
    setFailed(false)
  }

  function reset() {
    setOpen(false)
    setPicked(null)
    setError(null)
    setFailed(false)
  }

  function close() {
    focusChange.current = true
    reset()
  }

  /** Drops the pick while nothing was chosen before. The card stays, without the button that was pressed. */
  function decideLater() {
    reset()
    heading.current?.focus()
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setFailed(false)
    if (!value.to) {
      setError('to')
      radios.current?.focus()
      return
    }
    if (value.to === 'account' && !account) {
      setError('account')
      select.current?.focus()
      return
    }
    setError(null)
    const choice: LeftoverChoice = value.to === 'cash' ? { to: 'cash' } : { to: 'account', accountId: account!.id }
    const result = await changePlan((latest) => setLeftover(latest, choice))
    if (result.ok) close()
    else setFailed(true)
  }

  if (!card) {
    return (
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p id="left-over-line" className="min-w-0 wrap-break-word">
          {view.sentence}
        </p>
        {view.state === 'chosen' && !readOnly && (
          <Button
            ref={change}
            type="button"
            variant="link"
            className="px-0"
            aria-describedby="left-over-line"
            onClick={openLeftOver}
          >
            Change
          </Button>
        )}
      </div>
    )
  }

  return (
    <Card className="text-base">
      <CardContent className="gap-4">
        <h2 ref={heading} id="left-over" tabIndex={-1} className="rounded-md">
          Where should leftover cash go?
        </h2>
        <p className="wrap-break-word">{view.sentence}</p>
        {view.cashNote && <p className="text-sm text-muted-foreground">{view.cashNote}</p>}
        <form noValidate onSubmit={(event) => void save(event)} className="flex flex-col items-start gap-4">
          <div className="flex flex-col gap-2">
            <ChoiceList
              id="left-over-to"
              labelledBy="left-over"
              options={[
                { value: 'cash', label: 'Keep it in cash' },
                { value: 'account', label: 'Put it in an account', disabled: !view.accounts.length },
              ]}
              value={value.to}
              onChange={(to) => pick({ ...value, to })}
              errorId={error === 'to' ? 'left-over-error' : undefined}
              disabledReasonId="left-over-no-account"
              inputRef={radios}
            />
            {!view.accounts.length && (
              <p id="left-over-no-account" className="text-sm text-muted-foreground">
                Add an account under Accounts first.
              </p>
            )}
            {error === 'to' && (
              <p id="left-over-error" role="alert" className="flex items-start gap-1 text-sm text-destructive">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                Choose where leftover cash goes.
              </p>
            )}
          </div>
          {value.to === 'account' && (
            <div className="flex w-full max-w-sm flex-col gap-2">
              <FormField
                id="left-over-account"
                label="Account"
                error={error === 'account' ? 'Choose an account.' : undefined}
              >
                {(ids) => (
                  <NativeSelect
                    className="w-full"
                    {...ids}
                    ref={select}
                    value={account?.id ?? ''}
                    onChange={(event) => pick({ to: 'account', accountId: event.target.value })}
                  >
                    <NativeSelectOption value="">Choose an account</NativeSelectOption>
                    {view.accounts.map(({ id, name }) => (
                      <NativeSelectOption key={id} value={id}>
                        {name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              {account?.notes.map((note) => (
                <p key={note} className="text-sm text-muted-foreground">
                  {note}
                </p>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit">Save choice</Button>
            {plan.leftover && (
              <Button type="button" variant="outline" onClick={close}>
                Keep this choice
              </Button>
            )}
            {!plan.leftover && dirty && (
              <Button type="button" variant="outline" onClick={decideLater}>
                Decide later
              </Button>
            )}
          </div>
          {failed && <ErrorNotice>Your choice was not saved. Free up device storage, then try again.</ErrorNotice>}
        </form>
      </CardContent>
    </Card>
  )
}
