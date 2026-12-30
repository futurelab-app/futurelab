import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { HELD, heldBack, type Held } from '@/features/firelab/services/replacement'
import { readStoredPlan } from '@/data/planRepository'
import { readVersions, type StoredVersion } from '@/data/versionRepository'
import type { PlanDoc } from '@/domain/plan'
import type { PlanVersion } from '@/domain/planVersion'
import { previewRows, samePlan, type PreviewRow } from '@/features/firelab/services/planPreview'
import { replaceCurrentPlan, useReadOnly } from '@/features/firelab/services/planEditor'
import { useDollarMode } from '@/features/firelab/viewStore'
import { goToFirstDraft, useHasDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatDate } from '@/shared/format'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'

/** What is offered in place of the plan on this device, and how replacing it is worded. */
export type Comparison = {
  column: string
  plan: PlanDoc
  date: { label: string; value: string }
  /** The earlier versions that come with it, or null where this kind of replacement has none to count. */
  versions: readonly PlanVersion[] | null
  /** Said above the columns. */
  notes: readonly string[]
  /** Said above the columns when both plans are the same. */
  sameText?: string
  /** Said above the buttons. */
  lines(stored: readonly StoredVersion[], hasPlan: boolean): string[]
  reason: PlanVersion['reason']
  labels: { confirm: string; confirmWithoutPlan: string; busy: string; failed: string; readOnly: string }
  /** Whether it starts on the starter form, whose typed answers are then not kept. */
  fromStarter: boolean
  /** Whether "Keep what I have" takes focus when it appears, which it must not while a choice above is being made. */
  takeFocus: boolean
  onReplaced(previous: PlanDoc | null, replaced: PlanDoc): void
}

type Device = { plan: PlanDoc | null; versions: StoredVersion[] }

/** Why a press replaced nothing. */
type Problem = Held | 'conflict' | 'failed' | 'readOnly'

/** Changes with every change to the plan on the device. */
const planKey = ({ plan }: Device) => (plan ? `${plan.id}:${plan.revision}` : '')

async function readDevice(): Promise<Device | 'failed'> {
  try {
    const [stored, versions] = await Promise.all([readStoredPlan(), readVersions()])
    return { plan: stored?.plan ?? null, versions }
  } catch {
    return 'failed'
  }
}

function Column({ name, date, rows }: { name: string; date: Comparison['date']; rows: PreviewRow[] }) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-lg bg-background p-3">
      <h3 id={id} className="font-semibold">
        {name}
      </h3>
      <dl className="flex flex-col gap-2 text-sm">
        {[{ ...date, different: false }, ...rows].map(({ label, value, different }) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">
              {value}
              {different && <strong className="ml-2 font-semibold">Different</strong>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

type ComparedProps = {
  comparison: Comparison
  device: Device
  busy: boolean
  problem: Problem | null
  keep: RefObject<HTMLButtonElement | null>
  onKeep(): void
  onReplace(): void
  onGoToChange(): void
}

function Compared({ comparison, device, busy, problem, keep, onKeep, onReplace, onGoToChange }: ComparedProps) {
  const { plan, versions, labels, takeFocus } = comparison
  const readOnly = useReadOnly()
  // The plan as it was when the comparison appeared.
  const [first] = useState(() => planKey(device))
  const current = device.plan
  const [mode] = useDollarMode()
  const typed = useHasDraft()
  const count = versions === null ? null : device.versions.length

  const [here, theirs] = useMemo(() => {
    const incoming = { plan, versions: versions?.length ?? null }
    const stored = current && { plan: current, versions: count }
    return [stored ? previewRows(stored, incoming, mode) : null, previewRows(incoming, stored, mode)]
  }, [plan, versions, current, count, mode])

  useEffect(() => {
    if (takeFocus) keep.current?.focus()
  }, [takeFocus, keep])

  const notes = [
    'Results are before tax. Taxes will make them look worse.',
    ...comparison.notes,
    ...(comparison.sameText && current && samePlan(current, plan) ? [comparison.sameText] : []),
  ]
  const lines = [
    ...(current ? ['Your current plan is kept under Earlier versions.'] : []),
    ...comparison.lines(device.versions, !!current),
    ...(comparison.fromStarter && typed ? ['What you typed in the first questions is not kept.'] : []),
  ]
  const changed = current?.changedAt
  const shown = busy ? null : (problem ?? (readOnly ? 'readOnly' : planKey(device) === first ? null : 'conflict'))
  const messages: Record<Problem, string> = {
    ...HELD,
    conflict: 'Your plan changed in another tab. Check the preview again.',
    failed: labels.failed,
    readOnly: labels.readOnly,
  }

  return (
    <>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      <div className={here ? 'grid items-start gap-3 sm:grid-cols-2' : 'grid gap-3'}>
        {here && (
          <Column
            name="On this device now"
            date={{ label: 'Last changed', value: changed ? formatDate(changed) : 'Not recorded' }}
            rows={here}
          />
        )}
        <Column name={comparison.column} date={comparison.date} rows={theirs} />
      </div>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {shown && <ErrorNotice>{messages[shown]}</ErrorNotice>}
      {shown === 'here' && (
        <Button variant="outline" className="self-start" onClick={onGoToChange}>
          Go to the change
        </Button>
      )}
      {/* The safe choice comes first on a narrow screen. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button ref={keep} variant="outline" onClick={onKeep} disabled={busy} focusableWhenDisabled>
          Keep what I have
        </Button>
        <Button onClick={onReplace} disabled={busy || readOnly} focusableWhenDisabled>
          {busy ? labels.busy : current ? labels.confirm : labels.confirmWithoutPlan}
        </Button>
      </div>
    </>
  )
}

type Props = {
  open: boolean
  title: string
  /** Null while there is nothing to compare yet. */
  comparison: Comparison | null
  /** Above the comparison, and in its place until there is one. */
  children?: ReactNode
  onClose(): void
  returnFocus(): HTMLElement | null
}

/** Shows the plan on this device beside the one offered for it, and replaces only when asked to. */
export function PreviewDialog({ open, title, comparison, children, onClose, returnFocus }: Props) {
  const stored = useLiveQuery(readDevice)
  // What a refused replacement found, in case the stored plan changed without the live query hearing of it.
  const [latest, setLatest] = useState<PlanDoc | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  /** What was on screen when the button was pressed, which stays there while the replacement runs. */
  const [pressed, setPressed] = useState<Device | null>(null)
  /** Set once a replacement is done, or an unsaved entry is being gone to: focus is then placed elsewhere. */
  const [placed, setPlaced] = useState<'replaced' | 'draft' | null>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const found =
    stored && stored !== 'failed' && latest && latest.revision > (stored.plan?.revision ?? 0)
      ? { ...stored, plan: latest }
      : stored
  const device = pressed ?? found

  async function replace({ plan, versions, reason, fromStarter, onReplaced }: Comparison, shown: Device) {
    setProblem(null)
    setPressed(shown)
    setBusy(true)
    const stop = (why: Problem) => {
      setPressed(null)
      setBusy(false)
      setProblem(why)
    }
    // Checked again, because typing can have started since the file was chosen.
    const held = await heldBack(fromStarter)
    if (held) return stop(held)
    const expected = shown.plan && { id: shown.plan.id, revision: shown.plan.revision }
    const result = await replaceCurrentPlan(plan, { reason, expected, addVersions: versions ?? [] })
    if (result.ok) {
      setPlaced('replaced')
      onReplaced(shown.plan, result.plan)
      return onClose()
    }
    if (result.reason === 'conflict') setLatest(result.latest)
    stop(result.reason)
  }

  function goToChange() {
    setPlaced('draft')
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && !busy && onClose()}
      onOpenChangeComplete={(next) => !next && placed === 'draft' && goToFirstDraft()}
    >
      <DialogContent
        className="gap-4 sm:max-w-lg"
        showCloseButton={!busy}
        initialFocus={keep}
        finalFocus={placed ? false : () => returnFocus() ?? true}
      >
        <DialogTitle className="pr-10">{title}</DialogTitle>
        {children}
        {comparison && device === 'failed' && <ErrorNotice>{comparison.labels.failed}</ErrorNotice>}
        {comparison && device && device !== 'failed' && (
          <Compared
            comparison={comparison}
            device={device}
            busy={busy}
            problem={problem}
            keep={keep}
            onKeep={onClose}
            onReplace={() => void replace(comparison, device)}
            onGoToChange={goToChange}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
