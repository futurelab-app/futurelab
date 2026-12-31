import { useEffect, useSyncExternalStore } from 'react'
import { createHashRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { AppShell } from '@/app/AppShell'
import { BackupReminder } from '@/app/backup/BackupReminder'
import { RestoreButton } from '@/app/backup/RestoreButton'
import { RestoreDialog } from '@/app/backup/RestoreDialog'
import { OpenVersionsButton, RecoverDialog } from '@/app/backup/VersionsSection'
import { DataDialog } from '@/app/DataDialog'
import { markDataExplained } from '@/app/dataExplained'
import { NoticeLine } from '@/app/NoticeLine'
import { StorageNotice } from '@/app/storage/StorageNotice'
import { StorageScreen } from '@/app/storage/StorageScreen'
import { APP_VERSION } from '@/app/update/update'
import { UpdateBar } from '@/app/update/UpdateBar'
import { getStorageState, hasPlanOnScreen, openStorage, subscribeStorageState } from '@/data/storageState'
import { FirelabPage } from '@/features/firelab/FirelabPage'
import { coverEdge } from '@/shared/coveredEdges'
import { useHasDraft } from '@/shared/drafts'
import { Skeleton } from '@/shared/ui/skeleton'
import { Toaster } from '@/shared/ui/toast'

// A feature cannot reach the app, so what the app offers on the starter form is handed to the page.
const starterActions = (
  <>
    <RestoreButton fromStarter />
    <OpenVersionsButton />
  </>
)
const page = (
  <FirelabPage starterActions={starterActions} explanation={<DataDialog />} onExplained={markDataExplained} />
)
const router = createHashRouter([{ path: '*', element: page }])

const useStorageState = () => useSyncExternalStore(subscribeStorageState, getStorageState)

const coverBottom = (dock: HTMLDivElement | null) => (dock ? coverEdge('bottom', dock) : undefined)

export function App() {
  const storage = useStorageState()
  const hasDraft = useHasDraft()

  useEffect(() => {
    void openStorage()
    document.documentElement.dataset.appVersion = APP_VERSION
  }, [])

  // A tab whose database was upgraded elsewhere keeps its page, so that text typed there can still be copied.
  const showPage =
    storage.status === 'ready' || (storage.status === 'updatedElsewhere' && (hasPlanOnScreen() || hasDraft))
  const readOnly = storage.status === 'ready' && storage.readOnly
  const notice = storage.status === 'updatedElsewhere' ? storage.status : readOnly ? 'readOnly' : null

  return (
    <>
      <AppShell
        above={
          showPage &&
          (notice ? (
            <StorageNotice status={notice} />
          ) : (
            // Only one of the two shows anything at a time, and the notice goes first.
            <>
              <NoticeLine />
              <BackupReminder />
            </>
          ))
        }
      >
        {storage.status === 'opening' ? (
          <div aria-busy="true" className="mx-auto mt-16 flex max-w-120 flex-col gap-4">
            <Skeleton className="h-8" />
            <Skeleton className="h-4" />
            <Skeleton className="h-4" />
          </div>
        ) : showPage ? (
          <RouterProvider router={router} />
        ) : (
          <StorageScreen state={storage} />
        )}
      </AppShell>
      {storage.status === 'ready' && (
        <>
          <RestoreDialog />
          <RecoverDialog />
        </>
      )}
      {/* What stays at the bottom of the window is stacked here, so that a toast never covers the update bar. */}
      <div ref={coverBottom} className="pointer-events-none fixed inset-x-0 bottom-0 z-20">
        <Toaster />
        <UpdateBar />
      </div>
    </>
  )
}
