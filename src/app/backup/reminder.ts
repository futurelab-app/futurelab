import {
  dismissReminder,
  readBackupNote,
  readDay,
  writeDay,
  type BackupRecord,
  type DayKey,
} from '@/app/backup/backupRecord'
import { z } from '@/domain/zod'

/** The days without a backup, and the days a dismissal lasts. */
const DAYS = 30

export type ReminderInput = {
  today: Date
  plan: { id: string; revision: number }
  lastBackup: BackupRecord | null
  /** The day a plan was first seen. */
  clockStart: string | null
  /** The day the line was last dismissed. */
  hiddenFrom: string | null
}

const isDay = (text: string) => z.iso.date().safeParse(text).success

const twoDigits = (value: number) => String(value).padStart(2, '0')

const dayOf = (time: Date) => `${time.getFullYear()}-${twoDigits(time.getMonth() + 1)}-${twoDigits(time.getDate())}`

/** A stored day as a time on this device. Without the time of day it would be read as UTC. */
const startOf = (day: string) => new Date(isDay(day) ? `${day}T00:00` : NaN)

// Counted from calendar dates, because a day on which the clocks change is not 24 hours long.
const calendarDay = (time: Date) => Date.UTC(time.getFullYear(), time.getMonth(), time.getDate()) / 86_400_000

/** Not a number, and so never true of a comparison, when either is not a time. */
const daysFrom = (from: Date, to: Date) => calendarDay(to) - calendarDay(from)

export function isBackupDue({ today, plan, lastBackup, clockStart, hiddenFrom }: ReminderInput): boolean {
  if (hiddenFrom !== null && !(daysFrom(startOf(hiddenFrom), today) > DAYS)) return false
  if (!lastBackup) return clockStart !== null && daysFrom(startOf(clockStart), today) > DAYS
  const changed = lastBackup.planId !== plan.id || lastBackup.revision !== plan.revision
  return changed && daysFrom(new Date(lastBackup.at), today) > DAYS
}

/** A damaged day starts over from today, so that it cannot silence the line for good. */
function keptDay(key: DayKey, today: Date): string | null {
  const stored = readDay(key)
  if (stored === null || isDay(stored)) return stored
  writeDay(key, dayOf(today))
  return dayOf(today)
}

function startClock(today: Date): string {
  writeDay('futurelab.backupClock', dayOf(today))
  return dayOf(today)
}

/**
 * Whether the line is due, from what is stored, and the time of the last backup it then names. The first look at a plan
 * starts its 30 days.
 */
export function checkBackup(plan: ReminderInput['plan'], today: Date): { since: string | null } | null {
  const clockStart = keptDay('futurelab.backupClock', today) ?? startClock(today)
  const hiddenFrom = keptDay('futurelab.backupReminderHidden', today)
  const lastBackup = readBackupNote()
  if (lastBackup === 'damaged') return null
  if (!isBackupDue({ today, plan, lastBackup, clockStart, hiddenFrom })) return null
  return { since: lastBackup?.at ?? null }
}

export function hideReminder(today: Date): void {
  dismissReminder(dayOf(today))
}
