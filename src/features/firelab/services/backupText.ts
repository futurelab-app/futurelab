import { isNewerDatabase } from '@/data/db'
import { readStoredPlan } from '@/data/planRepository'
import { getStorageState } from '@/data/storageState'
import { readStoredData } from '@/data/storedData'
import { readVersions } from '@/data/versionRepository'
import { encodeBackup, type Backup, type BackupSettings } from '@/domain/backup'
import { isNewerFormat, migratePlan } from '@/domain/planMigrations'
import { MAX_VERSIONS, newestVersions, VERSION_REASONS, type PlanVersion } from '@/domain/planVersion'
import { z } from '@/domain/zod'
import { ENGINE_VERSION } from '@/engines/projection/simulate'

type About = { settings: BackupSettings; appVersion: string; exportedAt: string }

export type BackupText = {
  /** The plan in the file, to note as backed up. It is null for a copy of stored records, which are not checked. */
  plan: { id: string; revision: number } | null
  /** Waits for nothing, because the share sheet opens only when asked straight from a press. */
  write(kind: Backup['kind'], about: About): string
}

const text = (plan: BackupText['plan'], plans: readonly unknown[], versions: readonly unknown[]): BackupText => ({
  plan,
  write: (kind, about) => encodeBackup({ ...about, kind, plans, versions, engineVersion: ENGINE_VERSION }),
})

/** A stored version without the number storage gave it, which the file format has no place for. */
function unnumbered(row: unknown): Record<string, unknown> {
  const copy = { ...(row as Record<string, unknown>) }
  delete copy.seq
  return copy
}

/** Whether this or a newer version of the app can restore a file that holds this earlier version. */
function restorable({ savedAt, reason, plan }: Record<string, unknown>): boolean {
  if (!z.iso.datetime().safeParse(savedAt).success) return false
  // A newer version may keep plans for reasons of its own.
  if (isNewerFormat(plan)) return typeof reason === 'string'
  return VERSION_REASONS.some((known) => known === reason) && migratePlan(plan).status === 'current'
}

/** One version that cannot be restored, or one too many, would get the whole file refused. */
function versionsForFile(newestFirst: readonly unknown[]): PlanVersion[] {
  const versions = newestFirst
    .map(unnumbered)
    .filter(restorable)
    .map(({ savedAt, reason, plan }) => ({ savedAt, reason, plan }) as PlanVersion)
  return newestVersions(versions, MAX_VERSIONS)
}

/** For data a newer version has written, which this one passes on as it is. */
async function asStored(): Promise<BackupText | null> {
  const stored = await readStoredData()
  if (!stored?.plans.length) return null
  return text(null, stored.plans, versionsForFile(stored.versions.toReversed()))
}

/** What a backup file holds, or null when there is no plan to save. */
export async function backupText(): Promise<BackupText | null> {
  const state = getStorageState()
  if (state.status === 'ready' && !state.readOnly) {
    const stored = await readStoredPlan()
    if (!stored) return null
    // Another tab can bring in newer data before this one has noticed.
    if (!stored.newer && !isNewerDatabase()) {
      const { id, revision } = stored.plan
      return text({ id, revision }, [stored.plan], versionsForFile(await readVersions()))
    }
  }
  return asStored()
}

/** Every stored record, for data that cannot be opened. Nothing is left out, so it may not restore. */
export async function storedCopyText(): Promise<BackupText | null> {
  const stored = await readStoredData()
  if (!stored || (!stored.plans.length && !stored.versions.length)) return null
  return text(null, stored.plans, stored.versions.map(unnumbered))
}
