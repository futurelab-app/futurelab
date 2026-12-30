// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recordBackup, resetBackupRecord } from '@/app/backup/backupRecord'
import { checkBackup, hideReminder, isBackupDue, type ReminderInput } from '@/app/backup/reminder'

const LAST = 'futurelab.lastBackup'
const CLOCK = 'futurelab.backupClock'
const HIDDEN = 'futurelab.backupReminderHidden'

const PLAN = { id: 'plan-1', revision: 3 }
const CHANGED = { id: 'plan-1', revision: 4 }

/** A time on this device's clock. Months count from 1. */
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2027, month - 1, day, hour, minute)

const backupAt = (time: Date) => ({ at: time.toISOString(), planId: PLAN.id, revision: PLAN.revision })

const due = (input: Partial<ReminderInput>) =>
  isBackupDue({
    today: at(4, 1),
    plan: CHANGED,
    lastBackup: backupAt(at(3, 1)),
    clockStart: null,
    hiddenFrom: null,
    ...input,
  })

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  resetBackupRecord()
})

describe('when a backup is due', () => {
  it('is not due 30 days after the backup, and is due on day 31', () => {
    expect(due({ today: at(3, 31) })).toBe(false)
    expect(due({ today: at(4, 1) })).toBe(true)
  })

  // The clocks go forward in March in much of the world, which makes the span an hour short of whole days.
  it.each([
    ['late in the evening', at(3, 1, 23, 59), at(3, 31, 23, 59), at(4, 1, 0, 1)],
    ['just after midnight', at(3, 1, 0, 0), at(3, 31, 23, 59), at(4, 1, 0, 0)],
    ['before the clocks go back', at(10, 15, 0, 30), at(11, 14, 23, 59), at(11, 15, 0, 0)],
  ])('counts calendar days, with a backup made %s', (_, made, day30, day31) => {
    expect(due({ today: day30, lastBackup: backupAt(made) })).toBe(false)
    expect(due({ today: day31, lastBackup: backupAt(made) })).toBe(true)
  })

  it('is never due while the plan is the one backed up', () => {
    expect(due({ plan: PLAN, today: new Date(2040, 0, 1) })).toBe(false)
  })

  it('takes another plan than the one backed up as a change', () => {
    expect(due({ plan: { id: 'plan-2', revision: PLAN.revision } })).toBe(true)
  })

  it('counts from the first day where no backup was made', () => {
    const none = { lastBackup: null, clockStart: '2027-03-01' }
    expect(due({ ...none, today: at(3, 31) })).toBe(false)
    expect(due({ ...none, today: at(4, 1) })).toBe(true)
    expect(due({ lastBackup: null, clockStart: null })).toBe(false)
  })

  it('stays away for 30 days once dismissed, and is back on the 31st', () => {
    const hidden = { hiddenFrom: '2027-04-01' }
    expect(due({ ...hidden, today: at(4, 1) })).toBe(false)
    expect(due({ ...hidden, today: at(5, 1) })).toBe(false)
    expect(due({ ...hidden, today: at(5, 2) })).toBe(true)
  })

  it.each([
    ['a backup dated in the future', { lastBackup: backupAt(at(6, 1)) }],
    ['a first day in the future', { lastBackup: null, clockStart: '2027-06-01' }],
    ['a dismissal dated in the future', { hiddenFrom: '2027-06-01' }],
    ['a backup time that is not one', { lastBackup: { at: 'soon', planId: 'x', revision: 1 } }],
    ['a first day that is not one', { lastBackup: null, clockStart: 'soon' }],
    ['a dismissal that is not a day', { hiddenFrom: '2027-02-30' }],
  ])('is not due with %s', (_, input) => {
    expect(due(input)).toBe(false)
  })
})

describe('what is kept for the reminder', () => {
  it('starts the 30 days at the first look at a plan', () => {
    expect(checkBackup(PLAN, at(3, 1))).toBeNull()
    expect(localStorage.getItem(CLOCK)).toBe('2027-03-01')
    expect(checkBackup(PLAN, at(3, 31))).toBeNull()
    expect(checkBackup(PLAN, at(4, 1))).toEqual({ since: null })
    expect(localStorage.getItem(CLOCK)).toBe('2027-03-01')
  })

  it('gives the time of the last backup once it is old and the plan has changed', () => {
    const record = backupAt(at(3, 1))
    recordBackup(record)

    expect(checkBackup(CHANGED, at(4, 1))).toEqual({ since: record.at })
    expect(checkBackup(PLAN, at(4, 1))).toBeNull()
  })

  it('remembers a dismissal', () => {
    localStorage.setItem(CLOCK, '2027-01-01')
    hideReminder(at(4, 1))

    expect(localStorage.getItem(HIDDEN)).toBe('2027-04-01')
    expect(checkBackup(PLAN, at(5, 1))).toBeNull()
    expect(checkBackup(PLAN, at(5, 2))).toEqual({ since: null })
  })

  it('clears a dismissal when a backup is made, and counts again from the backup', () => {
    hideReminder(at(4, 1))

    recordBackup(backupAt(at(4, 2)))

    expect(localStorage.getItem(HIDDEN)).toBeNull()
    expect(checkBackup(CHANGED, at(5, 2))).toBeNull()
    expect(checkBackup(CHANGED, at(5, 3))).not.toBeNull()
  })

  it.each(['{"at":"soon"', '{"at":"soon","planId":"plan-1","revision":1}', '7'])(
    'is not due, without an error, while the note of the last backup reads %s',
    (stored) => {
      localStorage.setItem(CLOCK, '2027-01-01')
      localStorage.setItem(LAST, stored)

      expect(checkBackup(PLAN, at(4, 1))).toBeNull()
    },
  )

  it.each([CLOCK, HIDDEN])('starts over from today where %s is damaged', (key) => {
    localStorage.setItem(CLOCK, '2027-01-01')
    localStorage.setItem(key, 'soon')

    expect(checkBackup(PLAN, at(4, 1))).toBeNull()
    expect(localStorage.getItem(key)).toBe('2027-04-01')
    expect(checkBackup(PLAN, at(5, 2))).toEqual({ since: null })
  })

  it('is not due, without an error, when storage cannot be read', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked)

    expect(checkBackup(PLAN, at(4, 1))).toBeNull()
    expect(() => hideReminder(at(4, 1))).not.toThrow()
  })

  it('keeps what storage refuses to write, until everything is reset', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full.', 'QuotaExceededError')
    })
    expect(checkBackup(PLAN, at(3, 1))).toBeNull()
    expect(checkBackup(PLAN, at(4, 1))).toEqual({ since: null })
    hideReminder(at(4, 1))
    expect(checkBackup(PLAN, at(4, 2))).toBeNull()

    resetBackupRecord()
    full.mockRestore()

    expect(checkBackup(PLAN, at(4, 2))).toBeNull()
    expect(localStorage.getItem(CLOCK)).toBe('2027-04-02')
    expect(localStorage.getItem(HIDDEN)).toBeNull()
  })
})
