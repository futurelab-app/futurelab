import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { useBackupDialog } from '@/app/backup/backupDialogs'
import { SaveReport } from '@/app/backup/BackupSection'
import { useBackupFile } from '@/app/backup/useBackupFile'
import { isDataExplained, markDataExplained, subscribeDataExplained } from '@/app/dataExplained'
import { useSettings } from '@/app/settings/settingsOpen'
import { useReadOnly } from '@/features/firelab/services/planEditor'
import { startOver } from '@/features/firelab/startOver'
import { AboutYourData } from '@/shared/AboutYourData'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { useHasDraft } from '@/shared/drafts'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'

/** Its own component, so that the file's content is read only while the explanation is open. */
function BackupFirst() {
  const { ready, state, save } = useBackupFile()
  const busy = state.step === 'making'

  return (
    <div className="flex min-w-0 flex-col items-center">
      <Button
        variant="link"
        className="h-auto min-h-9 py-1 whitespace-normal"
        onClick={() => save('full')}
        disabled={ready !== 'ready' || busy}
        focusableWhenDisabled
      >
        {busy ? 'Making the file…' : 'Save a full backup first'}
      </Button>
      <SaveReport state={state} />
    </div>
  )
}

/**
 * Says once, to someone who already has a plan, where the data lives, and offers to start over. Nothing is written by
 * reading or closing it.
 */
export function DataDialog() {
  const explained = useSyncExternalStore(subscribeDataExplained, isDataExplained)
  const readOnly = useReadOnly()
  const hasDraft = useHasDraft()
  const settingsOpen = useSettings((state) => state.open)
  const backupOpen = useBackupDialog((state) => state.open)
  const [asking, setAsking] = useState(false)
  const keep = useRef<HTMLButtonElement>(null)
  const title = useId()
  // It waits while something else needs the person, or nothing could be saved.
  const due = !explained && !readOnly && !hasDraft && !settingsOpen && !backupOpen

  return (
    <>
      <Dialog open={due && !asking} onOpenChange={(open) => !open && markDataExplained()} disablePointerDismissal>
        <DialogContent className="gap-4" showCloseButton={false} initialFocus={keep} finalFocus={!asking}>
          <DialogTitle id={title}>Your data stays on this device</DialogTitle>
          {/* The facts scroll on a short screen, so that the choices stay within reach. */}
          <div
            role="region"
            aria-labelledby={title}
            tabIndex={0}
            className="flex min-h-24 flex-col gap-4 overflow-y-auto overscroll-contain"
          >
            <AboutYourData />
            <p>Do you want to start over with your real numbers?</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <Button ref={keep} onClick={markDataExplained}>
              Keep this plan
            </Button>
            <Button variant="outline" onClick={() => setAsking(true)}>
              Start over
            </Button>
            <BackupFirst />
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={due && asking}
        title="Start over with real numbers?"
        body="The first questions open. Your current plan stays until you finish them, then moves to Earlier versions."
        confirmLabel="Start over"
        cancelLabel="Keep this plan"
        onConfirm={startOver}
        onCancel={markDataExplained}
        finalFocus={false}
      />
    </>
  )
}
