import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type Ref } from 'react'
import { openBackupDialog } from '@/app/backup/backupDialogs'
import { HELD, type Held } from '@/features/firelab/services/replacement'
import { closeSettings, isSettingsOpen } from '@/app/settings/settingsOpen'
import { getStorageState, subscribeStorageState } from '@/data/storageState'
import { useReadOnly } from '@/features/firelab/services/planEditor'
import { anyDraftInOtherTabs, goToFirstDraft, hasDraftHere } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Button } from '@/shared/ui/button'

/** The hidden control behind the buttons that ask for a backup file. */
export function FilePicker({ ref, onChoose }: { ref: Ref<HTMLInputElement>; onChoose(file: File): void }) {
  return (
    <input
      ref={ref}
      type="file"
      accept=".json,application/json"
      hidden
      aria-label="Backup file"
      onChange={(event) => {
        const [file] = event.target.files ?? []
        // Cleared, so that choosing the same file again is heard.
        event.target.value = ''
        if (file) onChoose(file)
      }}
    />
  )
}

const settingsButton = () => document.querySelector<HTMLElement>('[data-settings-trigger]')

/** "Restore a backup file", in Settings and, with `fromStarter`, under the first questions. */
export function RestoreButton({ fromStarter = false }: { fromStarter?: boolean }) {
  const { status } = useSyncExternalStore(subscribeStorageState, getStorageState)
  const readOnly = useReadOnly()
  const input = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const reason = useId()
  const [held, setHeld] = useState<Held | null>(null)
  // What was last heard about other tabs, kept at hand because the press cannot wait to ask.
  const elsewhere = useRef(false)
  const off = readOnly && status !== 'opening'

  const look = useCallback(async () => (elsewhere.current = await anyDraftInOtherTabs()), [])

  useEffect(() => {
    void look()
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [look])

  async function press() {
    if (!fromStarter && hasDraftHere()) return setHeld('here')
    setHeld(null)
    const heldAlready = elsewhere.current
    // At once, because a browser opens a file picker only while the press is being handled.
    if (!heldAlready) input.current?.click()
    if (await look()) setHeld('elsewhere')
    else if (heldAlready) input.current?.click()
  }

  async function choose(file: File) {
    if (await look()) return setHeld('elsewhere')
    const returnFocus = isSettingsOpen() ? settingsButton : () => button.current
    // Settings closes first, so that only one dialog is open at a time.
    closeSettings(() => openBackupDialog({ kind: 'restore', file, fromStarter }, returnFocus))
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        ref={button}
        variant="outline"
        className="h-auto min-h-9 py-1 whitespace-normal"
        onClick={() => void press()}
        onPointerEnter={() => void look()}
        onPointerDown={() => void look()}
        onFocus={() => void look()}
        disabled={readOnly}
        focusableWhenDisabled
        aria-describedby={off ? reason : undefined}
      >
        Restore a backup file
      </Button>
      {off && <p id={reason}>Update FutureLab to restore.</p>}
      {held && <ErrorNotice>{HELD[held]}</ErrorNotice>}
      {held === 'here' && (
        <Button variant="outline" onClick={() => closeSettings(goToFirstDraft)}>
          Go to the change
        </Button>
      )}
      <FilePicker ref={input} onChoose={(file) => void choose(file)} />
    </div>
  )
}
