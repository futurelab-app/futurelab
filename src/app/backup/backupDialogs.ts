import { create } from 'zustand'
import type { StoredVersion } from '@/data/versionRepository'
import type { PlanDoc } from '@/domain/plan'

export type BackupRequest =
  | { kind: 'restore'; file: File; fromStarter: boolean }
  | { kind: 'recover'; version: StoredVersion & { plan: PlanDoc }; fromStarter: boolean }

type Focus = () => HTMLElement | null

type DialogState = {
  /** Kept while the dialog closes, so that it does not empty as it fades. */
  request: BackupRequest | null
  open: boolean
  /** A new number for every request, so that each starts from nothing. */
  serial: number
  /** Where focus goes when the dialog closes with nothing changed. */
  returnFocus: Focus
}

export const useBackupDialog = create<DialogState>()(() => ({
  request: null,
  open: false,
  serial: 0,
  returnFocus: () => null,
}))

export function openBackupDialog(request: BackupRequest, returnFocus: Focus): void {
  useBackupDialog.setState(({ serial }) => ({ request, open: true, serial: serial + 1, returnFocus }))
}

export function closeBackupDialog(): void {
  useBackupDialog.setState({ open: false })
}
