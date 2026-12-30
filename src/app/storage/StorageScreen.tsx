import { useState } from 'react'
import { StoredCopy } from '@/app/backup/BackupSection'
import { DeleteAllData } from '@/app/storage/DeleteAllData'
import { retryStorage, type StorageState } from '@/data/storageState'
import { reloadUnlessDraft } from '@/shared/drafts'
import { Button } from '@/shared/ui/button'

type Failure = Exclude<StorageState, { status: 'opening' | 'ready' }>

const SCREENS: Record<Failure['status'], { heading: string; body: string; action?: 'retry' | 'reload' }> = {
  unavailable: {
    heading: "FutureLab can't open storage",
    body: 'This can happen in private windows or when site storage is blocked. Use a normal window or allow storage, then try again. Nothing was erased.',
    action: 'retry',
  },
  unreadable: {
    heading: "Your saved plan couldn't be opened",
    body: 'Your data is still on this device and was not changed. Try again, or update the app.',
    action: 'retry',
  },
  blocked: {
    heading: 'Close other FutureLab tabs',
    body: 'Another tab is holding the old version open. Close it to continue.',
  },
  updatedElsewhere: {
    heading: 'FutureLab was updated in another tab',
    body: 'Reload to continue.',
    action: 'reload',
  },
  deletedElsewhere: {
    heading: 'Your data was deleted in another tab',
    body: 'Reload to start again.',
    action: 'reload',
  },
}

export function StorageScreen({ state }: { state: Failure }) {
  const { heading, body, action } = SCREENS[state.status]
  // The text and "Try again" speak of data that is still here, so both go while a deletion is pending.
  const [deleting, setDeleting] = useState(false)

  return (
    <div className="mx-auto mt-16 mb-16 flex max-w-120 flex-col items-start gap-4">
      <h2>{heading}</h2>
      {!deleting && <p>{body}</p>}
      {action === 'retry' && !deleting && <RetryButton />}
      {action === 'reload' && (
        <Button variant="outline" onClick={reloadUnlessDraft}>
          Reload
        </Button>
      )}
      {state.status === 'unreadable' && !deleting && <StoredCopy />}
      {state.status === 'unreadable' && <DeleteAllData onPending={setDeleting} />}
      {'detail' in state && (
        <details className="w-full text-sm">
          <summary className="cursor-pointer py-3">Details</summary>
          <p className="wrap-anywhere">{state.detail}</p>
        </details>
      )}
    </div>
  )
}

function RetryButton() {
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    setRetrying(true)
    await retryStorage()
    setRetrying(false)
  }

  return (
    <Button variant="outline" onClick={retry} disabled={retrying} focusableWhenDisabled>
      {retrying ? 'Trying…' : 'Try again'}
    </Button>
  )
}
