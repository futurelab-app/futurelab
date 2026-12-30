import { useSyncExternalStore } from 'react'
import { z } from '@/domain/zod'

const KEY = 'futurelab.lastBackup'

const recordSchema = z.object({ at: z.iso.datetime(), planId: z.string(), revision: z.int() })

export type BackupRecord = z.infer<typeof recordSchema>

/** The days the reminder counts from: when a plan was first seen, and when the line was last dismissed. */
export type DayKey = 'futurelab.backupClock' | 'futurelab.backupReminderHidden'

// Held here when storage refuses the write, so that it still counts until the page closes.
let unsaved: BackupRecord | null = null
const unsavedDays = new Map<DayKey, string>()

const listeners = new Set<() => void>()
let changes = 0

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

function changed(): void {
  changes++
  listeners.forEach((notify) => notify())
}

/** Goes up whenever this tab writes or forgets any of this, so that what was read before is read again. */
export const useBackupChanges = (): number => useSyncExternalStore(subscribe, () => changes)

export function recordBackup(record: BackupRecord): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(record))
    unsaved = null
  } catch {
    unsaved = record
  }
  // A dismissal was of the line about the backup before this one.
  unsavedDays.delete('futurelab.backupReminderHidden')
  try {
    localStorage.removeItem('futurelab.backupReminderHidden')
  } catch {
    // It runs out before the next reminder is due anyway.
  }
  changed()
}

export function readBackupNote(): BackupRecord | 'damaged' | null {
  if (unsaved) return unsaved
  try {
    const text = localStorage.getItem(KEY)
    return text === null ? null : (recordSchema.safeParse(JSON.parse(text)).data ?? 'damaged')
  } catch {
    return 'damaged'
  }
}

export function readLastBackup(): BackupRecord | null {
  const note = readBackupNote()
  return note === 'damaged' ? null : note
}

export function readDay(key: DayKey): string | null {
  try {
    return unsavedDays.get(key) ?? localStorage.getItem(key)
  } catch {
    return unsavedDays.get(key) ?? null
  }
}

export function writeDay(key: DayKey, day: string): void {
  try {
    localStorage.setItem(key, day)
    unsavedDays.delete(key)
  } catch {
    unsavedDays.set(key, day)
  }
}

/** Unlike `writeDay`, which also runs while the screen is being drawn, this one says that something changed. */
export function dismissReminder(day: string): void {
  writeDay('futurelab.backupReminderHidden', day)
  changed()
}

/** For when everything stored has just been deleted. */
export function resetBackupRecord(): void {
  unsaved = null
  unsavedDays.clear()
  changed()
}
