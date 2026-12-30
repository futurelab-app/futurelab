import { CircleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import type { PlanDoc } from '@/domain/plan'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatMonth } from '@/shared/format'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { WholeNumberInput } from '@/shared/inputs/WholeNumberInput'
import { parseMoney } from '@/shared/parse'
import { Alert, AlertDescription } from '@/shared/ui/alert'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { useReadOnly } from '../services/planEditor'
import { currentMonth } from '../services/planning'
import { HELD, heldBack } from '../services/replacement'
import {
  hasEntries,
  performRestart,
  readEntries,
  restartBlock,
  restartFields,
  reviewRestart,
  type Entries,
  type Review,
  type ValueField,
} from '../services/restarting'

const NOT_SAVED = 'Not saved. Your plan is unchanged. Free up device storage, then try again.'

const fieldId = (key: string) => `restart-${key}`

/** The safe choice comes first on a narrow screen. */
const BUTTONS = 'flex flex-col gap-2 sm:flex-row sm:justify-end'

type FieldProps = {
  field: ValueField
  entries: Entries
  errors: Record<string, string>
  type(key: string, text: string): void
}

function Value({ field, entries, errors, type }: FieldProps) {
  const id = fieldId(field.key)
  const { payment } = field
  const owed = parseMoney(entries[field.key] ?? '')

  return (
    <div role="group" aria-labelledby={`${id}-label`} className="flex flex-col gap-2 rounded-lg bg-background p-3">
      <FormField id={id} label={field.label} helper={field.helper} error={errors[field.key]}>
        {(ids) => <MoneyInput {...ids} value={entries[field.key] ?? ''} onChange={(text) => type(field.key, text)} />}
      </FormField>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        aria-describedby={`${id}-label`}
        onClick={() => type(field.key, field.same)}
      >
        Same as before
      </Button>
      {payment &&
        (owed.ok && owed.value === 0 ? (
          <p className="text-sm">Paid off. No more payments are counted.</p>
        ) : (
          <FormField id={fieldId(payment.key)} label="Monthly payment" error={errors[payment.key]}>
            {(ids) => (
              <MoneyInput
                {...ids}
                value={entries[payment.key] ?? payment.stored}
                onChange={(text) => type(payment.key, text)}
              />
            )}
          </FormField>
        ))}
    </div>
  )
}

function Lines({ heading, lines }: Review['groups'][number]) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="font-semibold">
        {heading}
      </h3>
      <ul className="flex flex-col gap-2 rounded-lg bg-background p-3">
        {lines.map(({ key, text, note, mark }) => (
          <li key={key}>
            <p className="tabular-nums">{text}</p>
            {(note || mark) && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {note && <span>{note}</span>}
                {mark && <Badge>{mark}</Badge>}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

type Props = {
  /** The plan on screen, which the dialog takes as it is when it opens. */
  plan: PlanDoc
  open: boolean
  onClose(): void
  returnFocus(): HTMLElement | null
}

/** Asks what everything is worth today, shows what that changes, and then restarts the plan from this month. */
export function UpdateBalancesDialog({ plan, open, onClose, returnFocus }: Props) {
  const [base, setBase] = useState(plan)
  // Fixed for as long as the dialog is open, so that the title, the review and the plan name the same month.
  const [month] = useState(currentMonth)
  const [entries, setEntries] = useState<Entries>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [missing, setMissing] = useState(0)
  /** Set in the second step. */
  const [review, setReview] = useState<Review | null>(null)
  const [problem, setProblem] = useState<'elsewhere' | 'failed' | null>(null)
  /** The stored plan that a refused restart found. */
  const [theirs, setTheirs] = useState<PlanDoc | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [discarded, setDiscarded] = useState(false)
  const running = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const readOnly = useReadOnly()

  const fields = restartFields(base, month)
  const block = restartBlock(base, month)
  const dirty = open && hasEntries(base, entries)
  const startMonth = formatMonth(month)
  const firstKey = fields.endAge ? 'endAge' : fields.groups[0]?.fields[0]?.key
  const first = () => (firstKey ? document.getElementById(fieldId(firstKey)) : null)

  useDraft(dirty, () => first()?.focus())

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function type(key: string, text: string) {
    setEntries((typed) => ({ ...typed, [key]: text }))
    setErrors((found) => Object.fromEntries(Object.entries(found).filter(([field]) => field !== key)))
    setMissing(0)
  }

  /** Goes to the second step, or back to the first field that needs something. */
  function check(of: PlanDoc) {
    const read = readEntries(of, month, entries)
    flushSync(() => {
      setErrors(read.ok ? {} : read.errors)
      setMissing(read.ok ? 0 : read.missing)
      setReview(read.ok ? reviewRestart(of, read.values) : null)
    })
    if (read.ok) title.current?.focus()
    else document.getElementById(fieldId(Object.keys(read.errors)[0]!))?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setProblem(null)
    // Its own entries are what is being saved, so only those of other tabs hold it back.
    if (readEntries(base, month, entries).ok && (await heldBack(true))) return setProblem('elsewhere')
    check(base)
  }

  function back() {
    flushSync(() => {
      setReview(null)
      setProblem(null)
      setTheirs(null)
    })
    title.current?.focus()
  }

  function reviewAgain(latest: PlanDoc) {
    setBase(latest)
    setTheirs(null)
    setProblem(null)
    if (restartBlock(latest, month)) setReview(null)
    else check(latest)
  }

  async function restart(next: PlanDoc) {
    // A second press can arrive before the buttons are disabled.
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    if (await heldBack(true)) setProblem('elsewhere')
    else {
      const result = await performRestart(base, next)
      if (result.ok) return onClose()
      if (result.reason === 'conflict' && result.latest) setTheirs(result.latest)
      else if (result.reason !== 'readOnly') setProblem('failed')
    }
    running.current = false
    setBusy(false)
  }

  function requestClose() {
    if (busy) return
    if (dirty) setAsking(true)
    else onClose()
  }

  const notice = problem && <ErrorNotice>{problem === 'failed' ? NOT_SAVED : HELD[problem]}</ErrorNotice>

  return (
    <Dialog open={open} onOpenChange={(next) => !next && requestClose()}>
      <DialogContent
        className="gap-4 sm:max-w-lg"
        showCloseButton={!busy}
        initialFocus={() => first() ?? true}
        // Once the plan is replaced, the page places focus itself.
        finalFocus={busy ? false : () => returnFocus() ?? true}
      >
        <DialogTitle ref={title} tabIndex={-1} className="pr-10">
          {review ? 'Check the new amounts' : `Update balances to ${startMonth}`}
        </DialogTitle>

        {block ? (
          <>
            <p>{block}</p>
            <div className={BUTTONS}>
              <Button variant="outline" onClick={requestClose}>
                Close without updating
              </Button>
            </div>
          </>
        ) : review ? (
          <>
            <p>
              Today's dollars now mean {startMonth} dollars, so figures shown that way change for that reason alone.
            </p>
            {review.groups.map((group) => (
              <Lines key={group.heading} {...group} />
            ))}
            <p className="text-sm text-muted-foreground">You can change any amount afterwards.</p>
            {theirs && (
              <Alert>
                <CircleAlert aria-hidden="true" />
                <AlertDescription className="flex flex-col items-start gap-2 text-foreground">
                  <span>This plan changed in another tab. Your entries are still here.</span>
                  <Button variant="outline" onClick={() => reviewAgain(theirs)}>
                    Review again
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {notice}
            <div className={BUTTONS}>
              <Button variant="outline" onClick={back} disabled={busy} focusableWhenDisabled>
                Back to balances
              </Button>
              <Button
                className="h-auto min-h-9 whitespace-normal"
                onClick={() => void restart(review.next)}
                disabled={busy || readOnly || !!theirs}
                focusableWhenDisabled
              >
                {busy ? 'Restarting…' : `Restart the plan from ${startMonth}`}
              </Button>
            </div>
          </>
        ) : (
          <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
            <p>Enter what each one is worth today. The plan will then start this month.</p>
            {fields.endAge && (
              <FormField id={fieldId('endAge')} label="Plan to age" helper={fields.endAge.helper} error={errors.endAge}>
                {(ids) => (
                  <WholeNumberInput {...ids} value={entries.endAge ?? ''} onChange={(text) => type('endAge', text)} />
                )}
              </FormField>
            )}
            {fields.groups.map((group) => (
              <section key={group.heading} aria-label={group.heading} className="flex flex-col gap-2">
                <h3 className="font-semibold">{group.heading}</h3>
                {group.fields.map((field) => (
                  <Value key={field.key} field={field} entries={entries} errors={errors} type={type} />
                ))}
              </section>
            ))}
            {/* In the page before anything is said, and it takes no room while empty. */}
            <p aria-live="polite" className="text-sm text-destructive empty:-mt-4">
              {missing > 0 && (missing === 1 ? '1 value is missing.' : `${missing} values are missing.`)}
            </p>
            {notice}
            <div className={BUTTONS}>
              <Button type="button" variant="outline" onClick={requestClose}>
                Close without updating
              </Button>
              <Button type="submit" disabled={readOnly}>
                Review changes
              </Button>
            </div>
          </form>
        )}

        <ConfirmDialog
          open={asking}
          title="Discard your changes?"
          body="What you typed in Update balances has not been saved."
          confirmLabel="Discard changes"
          cancelLabel="Keep editing"
          // When discarding, focus returns to what opened the dialog below.
          finalFocus={!discarded}
          onConfirm={() => {
            flushSync(() => setDiscarded(true))
            setAsking(false)
            onClose()
          }}
          onCancel={() => setAsking(false)}
        />
      </DialogContent>
    </Dialog>
  )
}
