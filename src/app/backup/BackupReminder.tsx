import { useMemo, useState } from 'react'
import { useBackupChanges } from '@/app/backup/backupRecord'
import { checkBackup, hideReminder } from '@/app/backup/reminder'
import { BACKUP_FAILED, backupMade, useBackupFile } from '@/app/backup/useBackupFile'
import { LineFrame } from '@/app/NoticeLine'
import { usePlan } from '@/features/firelab/services/planning'
import { formatDate } from '@/shared/format'
import { useNotice } from '@/shared/notices'
import { Button } from '@/shared/ui/button'

type Due = ReturnType<typeof checkBackup>

type LineProps = { due: Due; onSave(): void; onClose(): void }

function ReminderLine({ due, onSave, onClose }: LineProps) {
  const { ready, state, save } = useBackupFile()
  const busy = state.step === 'making'
  const done = state.step === 'done'
  if (!due && !busy && !done) return null

  function dismiss() {
    if (due) hideReminder(new Date())
    onClose()
  }

  const text = done
    ? backupMade(state.name)
    : state.step === 'failed'
      ? BACKUP_FAILED
      : due?.since
        ? `You have not saved a backup since ${formatDate(due.since)}, and your plan has changed.`
        : 'Your plan has not been backed up yet.'

  return (
    <LineFrame shown>
      {/* A status and no alert: the line waits to be read. What a save says in its place is announced. */}
      <p role="status" className="min-w-0 flex-1 wrap-anywhere">
        {text}
      </p>
      <div className="flex flex-wrap gap-2">
        {!done && (
          <Button
            variant="outline"
            className="h-auto min-h-9 py-1 whitespace-normal"
            onClick={() => {
              onSave()
              save('full')
            }}
            disabled={ready !== 'ready' || busy}
            focusableWhenDisabled
          >
            {busy ? 'Making the file…' : 'Save a full backup'}
          </Button>
        )}
        <Button variant="outline" onClick={dismiss} disabled={busy} focusableWhenDisabled>
          Dismiss
        </Button>
      </div>
    </LineFrame>
  )
}

/** The one quiet line that says a backup is due. It gives way to any other notice. */
export function BackupReminder() {
  const state = usePlan()
  const notice = useNotice()
  const changes = useBackupChanges()
  const id = state.status === 'ready' ? state.plan.id : null
  const revision = state.status === 'ready' ? state.plan.revision : 0
  // Decided when a plan appears, when it is saved and when a backup or a dismissal is noted, never on a timer.
  // `changes` is not read here, but what it counts is stored data that `checkBackup` reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const due = useMemo(() => (id === null ? null : checkBackup({ id, revision }, new Date())), [id, revision, changes])
  // Its own backup ends what made it due, and it stays to name the file.
  const [saving, setSaving] = useState(false)

  if (notice || (!due && !saving)) return null
  return <ReminderLine due={due} onSave={() => setSaving(true)} onClose={() => setSaving(false)} />
}
