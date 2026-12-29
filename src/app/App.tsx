import { Info } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { createHashRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { StorageNotice } from '@/app/storage/StorageNotice'
import { StorageScreen } from '@/app/storage/StorageScreen'
import { APP_VERSION } from '@/app/update/update'
import { UpdateBar } from '@/app/update/UpdateBar'
import { getStorageState, hasPlanOnScreen, openStorage, subscribeStorageState } from '@/data/storageState'
import { FirelabPage } from '@/features/firelab/FirelabPage'
import { Skeleton } from '@/shared/ui/skeleton'

const router = createHashRouter([{ path: '*', element: <FirelabPage /> }])

const useStorageState = () => useSyncExternalStore(subscribeStorageState, getStorageState)

export function App() {
  const storage = useStorageState()

  useEffect(() => {
    void openStorage()
    document.documentElement.dataset.appVersion = APP_VERSION
  }, [])

  // A tab whose database was upgraded elsewhere keeps its page, so that text typed there can still be copied.
  const showPage = storage.status === 'ready' || (storage.status === 'updatedElsewhere' && hasPlanOnScreen())
  const readOnly = storage.status === 'ready' && storage.readOnly
  const notice = storage.status === 'updatedElsewhere' ? storage.status : readOnly ? 'readOnly' : null

  return (
    <>
      <div className="flex items-start gap-1 bg-card px-4 py-2 text-sm sm:px-6 lg:px-8">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-semibold">Not ready for real data.</strong> Use made-up numbers.
        </p>
      </div>
      <header className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
        <h1>FutureLab</h1>
      </header>
      {showPage && notice && <StorageNotice status={notice} />}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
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
      </main>
      <UpdateBar />
    </>
  )
}
