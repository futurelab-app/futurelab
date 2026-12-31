import type { ReactNode } from 'react'
import { readLastBackup } from '@/app/backup/backupRecord'
import { RestoreButton } from '@/app/backup/RestoreButton'
import { BACKUP_FAILED, backupMade, useBackupFile, useStoredCopy, type SaveState } from '@/app/backup/useBackupFile'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatDate } from '@/shared/format'
import { Button } from '@/shared/ui/button'

type SaveButtonProps = { busy: boolean; disabled: boolean; onClick(): void; children: ReactNode }

function SaveButton({ busy, disabled, onClick, children }: SaveButtonProps) {
  return (
    <Button
      variant="outline"
      className="h-auto min-h-9 py-1 whitespace-normal"
      onClick={onClick}
      disabled={disabled}
      focusableWhenDisabled
    >
      {busy ? 'Making the file…' : children}
    </Button>
  )
}

export function SaveReport({ state }: { state: SaveState<string> }) {
  return (
    <>
      {/* Present before it has text, so that the text is announced. */}
      <p role="status" className="wrap-anywhere">
        {state.step === 'done' && backupMade(state.name)}
      </p>
      {state.step === 'failed' && <ErrorNotice>{BACKUP_FAILED}</ErrorNotice>}
    </>
  )
}

/** What the Backup section of Settings holds. */
export function BackupSection() {
  const { ready, state, save } = useBackupFile()
  const last = readLastBackup()
  const busy = state.step === 'making' ? state.key : null
  const disabled = ready !== 'ready' || busy !== null

  return (
    <>
      <p>{last ? `Last backup: ${formatDate(last.at)}.` : 'No backup yet.'}</p>
      <div className="flex flex-wrap gap-2">
        <SaveButton busy={busy === 'full'} disabled={disabled} onClick={() => save('full')}>
          Save a full backup
        </SaveButton>
        <SaveButton busy={busy === 'plan'} disabled={disabled} onClick={() => save('plan')}>
          Save this plan only
        </SaveButton>
      </div>
      {ready === 'none' && <p>There is no plan to save yet.</p>}
      <SaveReport state={state} />
      <RestoreButton />
      <p>
        A full backup holds your plan, your earlier versions with their older balances, and your settings. A single-plan
        file holds only the current plan. Neither is locked with a password, so keep it somewhere private.
      </p>
    </>
  )
}

/** For data that cannot be opened, so that it can be kept before it is deleted. */
export function StoredCopy() {
  const { ready, state, save } = useStoredCopy()
  if (ready === 'none') return null
  const busy = state.step === 'making'

  return (
    <div className="flex flex-col items-start gap-2">
      <SaveButton busy={busy} disabled={ready !== 'ready' || busy} onClick={save}>
        Save a copy of the stored data
      </SaveButton>
      <SaveReport state={state} />
    </div>
  )
}
