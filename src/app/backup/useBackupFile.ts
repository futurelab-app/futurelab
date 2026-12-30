import { useLiveQuery } from 'dexie-react-hooks'
import { useState, useSyncExternalStore } from 'react'
import { recordBackup } from '@/app/backup/backupRecord'
import { saveFile } from '@/app/backup/saveFile'
import { useTheme } from '@/app/settings/theme'
import { APP_VERSION } from '@/app/update/update'
import { getStorageState, subscribeStorageState } from '@/data/storageState'
import type { Backup } from '@/domain/backup'
import { backupText, storedCopyText, type BackupText } from '@/features/firelab/services/backupText'
import { useDollarMode } from '@/features/firelab/viewStore'

export type SaveState<Key> =
  { step: 'idle' } | { step: 'making'; key: Key } | { step: 'done'; name: string } | { step: 'failed' }

/** What was read for a file. It is undefined until then, and 'failed' when reading did not work. */
type Source = BackupText | null | 'failed' | undefined

export const backupMade = (name: string) => `Backup file made: ${name}. Check that it is where you keep your files.`

export const BACKUP_FAILED = "The backup file couldn't be made. Your data is unchanged. Try again."

const twoDigits = (value: number) => String(value).padStart(2, '0')

/** Named by the day on this device, and by nothing that is in the file. */
const fileName = (name: string, day: Date) =>
  `futurelab-${name}-${day.getFullYear()}-${twoDigits(day.getMonth() + 1)}-${twoDigits(day.getDate())}.json`

function useSaving<Key extends string>(source: Source) {
  const [theme] = useTheme()
  const [dollarMode] = useDollarMode()
  const [state, setState] = useState<SaveState<Key>>({ step: 'idle' })

  function save(key: Key, kind: Backup['kind'], name: string) {
    const now = new Date()
    const exportedAt = now.toISOString()
    let file: File
    try {
      if (!source || source === 'failed') throw new Error('Nothing was read.')
      const text = source.write(kind, { settings: { theme, dollarMode }, appVersion: APP_VERSION, exportedAt })
      file = new File([text], fileName(name, now), { type: 'application/json' })
    } catch {
      setState({ step: 'failed' })
      return
    }
    const { plan } = source
    // Before anything else, so that the share sheet still counts the press.
    const saving = saveFile(file)
    setState({ step: 'making', key })
    void saving.then((outcome) => {
      if (outcome === 'cancelled') return setState({ step: 'idle' })
      if (outcome === 'failed') return setState({ step: 'failed' })
      if (plan) recordBackup({ at: exportedAt, planId: plan.id, revision: plan.revision })
      setState({ step: 'done', name: file.name })
    })
  }

  return { state, save }
}

const failed = () => 'failed' as const

/**
 * Saving a backup file. The content is read ahead of any press and kept up to date, and `ready` says whether there is
 * something to save.
 */
export function useBackupFile() {
  const storage = useSyncExternalStore(subscribeStorageState, getStorageState)
  const readOnly = storage.status === 'ready' && storage.readOnly
  const source = useLiveQuery(
    () => (storage.status === 'opening' ? undefined : backupText().catch(failed)),
    [storage.status, readOnly],
  )
  const { state, save } = useSaving<Backup['kind']>(source)

  return {
    ready: source === undefined ? 'loading' : source === null ? 'none' : 'ready',
    state,
    save: (kind: Backup['kind']) => save(kind, kind, kind === 'full' ? 'backup' : 'plan'),
  } as const
}

/** Saving a copy of data that cannot be opened. It is not noted as a backup. */
export function useStoredCopy() {
  const source = useLiveQuery(() => storedCopyText().catch(failed), [])
  const { state, save } = useSaving<'copy'>(source)

  return {
    ready: source === undefined ? 'loading' : source === null ? 'none' : 'ready',
    state,
    save: () => save('copy', 'full', 'stored-data'),
  } as const
}
