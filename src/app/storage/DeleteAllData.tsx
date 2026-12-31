import { useState } from 'react'
import { resetBackupRecord } from '@/app/backup/backupRecord'
import { resetDataExplained } from '@/app/dataExplained'
import { resetTheme } from '@/app/settings/theme'
import { deleteAllData } from '@/data/deleteAll'
import { resetDollarMode } from '@/features/firelab/viewStore'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { dismissNotice } from '@/shared/notices'
import { Button } from '@/shared/ui/button'
import { showToast } from '@/shared/ui/toast'

type Step = 'idle' | 'asking' | 'deleting' | 'waiting' | 'failed'

type Props = {
  /** Says when a deletion starts and ends, so that nothing around it speaks of the data or closes meanwhile. */
  onPending?(pending: boolean): void
  /** Called only once the data is gone. This button may have left the screen by then. */
  onDeleted?(): void
}

export function DeleteAllData({ onPending, onDeleted }: Props) {
  const [step, setStep] = useState<Step>('idle')
  const [gone, setGone] = useState(false)

  async function remove() {
    setStep('deleting')
    onPending?.(true)
    const { ok } = await deleteAllData(() => setStep('waiting'))
    setGone(ok)
    setStep(ok ? 'idle' : 'failed')
    onPending?.(false)
    if (!ok) return
    // Their stored choices are gone, so the screen goes back to the defaults too.
    resetTheme()
    resetDollarMode()
    resetBackupRecord()
    resetDataExplained()
    dismissNotice()
    showToast('deleted', 'All FutureLab data was deleted.')
    onDeleted?.()
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="outline"
        // Its label wraps where text is large and the screen narrow. The outline button's dark hover fill would leave
        // this text below the contrast it needs.
        className="h-auto min-h-9 py-1 whitespace-normal text-destructive hover:text-destructive dark:hover:bg-accent"
        onClick={() => setStep('asking')}
        disabled={step === 'deleting' || step === 'waiting'}
        focusableWhenDisabled
      >
        {step === 'waiting' ? 'Deleting…' : 'Delete all FutureLab data'}
      </Button>
      {/* Present before it has text, so that the text is announced. */}
      <p role="status">{step === 'waiting' && 'Close other FutureLab tabs to finish deleting.'}</p>
      {step === 'failed' && <ErrorNotice>Your data couldn't be deleted. Try again.</ErrorNotice>}
      <ConfirmDialog
        open={step === 'asking' || step === 'deleting'}
        title="Delete all FutureLab data?"
        body="This removes your plan, earlier versions and settings from this browser. Backup files you saved stay where you put them. Without one, this can't be undone. Other sites are not affected."
        confirmLabel="Delete all data"
        busyLabel="Deleting…"
        cancelLabel="Keep my data"
        destructive
        onConfirm={remove}
        onCancel={() => setStep('idle')}
        // Once the data is gone, focus is the caller's to place.
        finalFocus={!gone}
      />
    </div>
  )
}
