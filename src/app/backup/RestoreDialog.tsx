import { CircleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { closeBackupDialog, useBackupDialog, type BackupRequest } from '@/app/backup/backupDialogs'
import { PreviewDialog, type Comparison } from '@/app/backup/PreviewDialog'
import { announceReplacement } from '@/features/firelab/services/replacement'
import { FilePicker } from '@/app/backup/RestoreButton'
import { currentTheme, setTheme } from '@/app/settings/theme'
import { applyUpdate, useUpdateState } from '@/app/update/update'
import { BACKUP_LIMIT_BYTES, readBackup, type Backup, type BackupProblem } from '@/domain/backup'
import type { PlanDoc } from '@/domain/plan'
import { toMonthIndex } from '@/domain/months'
import { droppedVersions, netWorthAtStart } from '@/features/firelab/services/planPreview'
import { currentDollarMode, setDollarMode } from '@/features/firelab/viewStore'
import { formatDate, formatMonth } from '@/shared/format'
import { Button } from '@/shared/ui/button'
import { Label } from '@/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'

type Refusal = BackupProblem | 'tooLarge' | 'unreadable'
type Checked = { ok: true; backup: Backup } | { ok: false; reason: Refusal }

/** Nothing is written here: a file is only looked at until the person asks for the replacement. */
async function check(file: File): Promise<Checked> {
  if (file.size > BACKUP_LIMIT_BYTES) return { ok: false, reason: 'tooLarge' }
  let text: string
  try {
    text = await file.text()
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  return readBackup(text)
}

const REFUSALS: Record<Refusal, [heading: string, body: string]> = {
  tooLarge: [
    'This file is too large',
    'A FutureLab backup is under 10 MB, so this file was not read. Nothing was changed.',
  ],
  notBackup: [
    'This is not a FutureLab backup',
    "Choose a file saved with FutureLab's backup buttons. Nothing was changed.",
  ],
  damaged: [
    'This backup is damaged',
    "It is incomplete or was changed, so it can't be restored. Nothing was changed. Try an older backup.",
  ],
  newer: ['This backup is from a newer version', 'Update FutureLab, then restore it. Nothing was changed.'],
  noPlan: ['This backup holds no plan', 'Nothing was changed.'],
  unreadable: ["The file couldn't be read", 'Choose it again. Nothing was changed.'],
}

function Refused({ reason, onChoose }: { reason: Refusal; onChoose(file: File): void }) {
  const [heading, body] = REFUSALS[reason]
  const update = useUpdateState()
  const input = useRef<HTMLInputElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => close.current?.focus(), [])

  function updateNow() {
    // Closed first, because what the update has to say appears in the bar behind this dialog.
    closeBackupDialog()
    void applyUpdate()
  }

  return (
    <>
      <div role="alert" className="flex items-start gap-2 rounded-md bg-destructive-surface p-4">
        <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0 text-destructive" />
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold">{heading}</h3>
          <p>{body}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button ref={close} variant="outline" onClick={closeBackupDialog}>
          Close restore
        </Button>
        <Button variant="outline" onClick={() => input.current?.click()}>
          Choose another file
        </Button>
        {reason === 'newer' && update !== 'none' && (
          <Button onClick={updateNow} disabled={update === 'updating'} focusableWhenDisabled>
            Update now
          </Button>
        )}
        <FilePicker ref={input} onChoose={onChoose} />
      </div>
    </>
  )
}

type ChoiceProps = { plans: readonly PlanDoc[]; choice: string | null; onChoose(id: string): void }

function PlanChoice({ plans, choice, onChoose }: ChoiceProps) {
  return (
    <RadioGroup aria-label="Choose the plan to restore" value={choice} onValueChange={(id) => onChoose(id as string)}>
      <p aria-hidden="true">Choose the plan to restore</p>
      {plans.map((plan, index) => (
        <Label key={plan.id} htmlFor={`restore-plan-${index}`} className="font-normal pointer-coarse:min-h-11">
          <RadioGroupItem id={`restore-plan-${index}`} value={plan.id} />
          Plan {index + 1}: starts {formatMonth(toMonthIndex(plan.startMonth))}, net worth {netWorthAtStart(plan)}
        </Label>
      ))}
    </RadioGroup>
  )
}

function restoreComparison(backup: Backup, plan: PlanDoc, fromStarter: boolean): Comparison {
  return {
    column: 'In the backup',
    plan,
    date: { label: 'Backup made', value: formatDate(backup.exportedAt) },
    versions: backup.versions,
    notes: backup.older ? ['This backup is from an older version of FutureLab. It is updated as it is restored.'] : [],
    sameText: 'This backup matches what is on this device.',
    lines(stored, hasPlan) {
      if (!backup.versions.length) return ['This file has no earlier versions. Yours stay.']
      const joined = 'Earlier versions in the file join the ones here. The newest 10 are kept.'
      const dropped = droppedVersions(stored, backup.versions, hasPlan)
      if (!dropped) return [joined]
      return [joined, `${dropped} older ${dropped === 1 ? 'version' : 'versions'} will be dropped.`]
    },
    reason: 'restore',
    labels: {
      confirm: 'Replace with the backup',
      confirmWithoutPlan: 'Restore this backup',
      busy: 'Restoring…',
      failed: 'Not restored. Your data is unchanged. Free up device storage, then try again.',
      readOnly: 'Update FutureLab to restore.',
    },
    fromStarter,
    takeFocus: backup.plans.length === 1,
    onReplaced(previous, replaced) {
      const before = { theme: currentTheme(), dollarMode: currentDollarMode() }
      if (backup.settings) {
        setTheme(backup.settings.theme)
        setDollarMode(backup.settings.dollarMode)
      }
      announceReplacement(previous, replaced, {
        text: previous ? 'Backup restored. Your previous plan is kept under Earlier versions.' : 'Backup restored.',
        label: 'Undo restore',
        undone() {
          if (!backup.settings) return
          setTheme(before.theme)
          setDollarMode(before.dollarMode)
        },
      })
    },
  }
}

type Props = {
  request: Extract<BackupRequest, { kind: 'restore' }>
  open: boolean
  returnFocus(): HTMLElement | null
}

function Restore({ request, open, returnFocus }: Props) {
  const { fromStarter } = request
  const [file, setFile] = useState(request.file)
  const [looked, setLooked] = useState<{ file: File; result: Checked } | null>(null)
  const [choice, setChoice] = useState<string | null>(null)
  // What was found in another file says nothing about this one.
  const checked = looked?.file === file ? looked.result : null

  useEffect(() => {
    let live = true
    void check(file).then((result) => live && setLooked({ file, result }))
    return () => void (live = false)
  }, [file])

  function chooseAnother(next: File) {
    setChoice(null)
    setFile(next)
  }

  const backup = checked?.ok ? checked.backup : null
  const plan = backup && (backup.plans.length === 1 ? backup.plans[0] : backup.plans.find(({ id }) => id === choice))

  return (
    <PreviewDialog
      open={open}
      title="Restore a backup"
      comparison={backup && plan ? restoreComparison(backup, plan, fromStarter) : null}
      onClose={closeBackupDialog}
      returnFocus={returnFocus}
    >
      {!checked && <p role="status">Checking the file…</p>}
      {checked && !checked.ok && <Refused reason={checked.reason} onChoose={chooseAnother} />}
      {backup && backup.plans.length > 1 && <PlanChoice plans={backup.plans} choice={choice} onChoose={setChoice} />}
      {!plan && checked?.ok !== false && (
        <Button variant="outline" className="sm:self-end" onClick={closeBackupDialog}>
          Close restore
        </Button>
      )}
    </PreviewDialog>
  )
}

/** The dialog that a chosen backup file opens. */
export function RestoreDialog() {
  const { request, open, serial, returnFocus } = useBackupDialog()

  // A page that goes, as when the data is deleted in another tab, takes its dialog with it.
  useEffect(() => closeBackupDialog, [])

  if (request?.kind !== 'restore') return null
  return <Restore key={serial} request={request} open={open} returnFocus={returnFocus} />
}
