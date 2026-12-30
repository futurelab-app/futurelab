import { afterEach, describe, expect, test, vi } from 'vitest'
import { readBackup } from '@/domain/backup'
import type { PlanDoc } from '@/domain/plan'
import { MAX_VERSIONS } from '@/domain/planVersion'
import { formatDate, formatDateTime } from '@/shared/format'
import { CURRENT_DATABASE, rawDatabase, rawPut, rawVersions, tables } from './database'
import { NEWER_DATABASE, NEWER_FORMAT } from './newer'
import { starter } from './plans'
import { closeAndDeleteAll, connect, databaseNames, done, nativeVersion, tab } from './tabs'

const plan = starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })
const damaged = { id: plan.id, schemaVersion: 2, revision: 1, accounts: 'damaged' }
const about = {
  settings: { theme: 'dark', dollarMode: 'future' },
  appVersion: '0.0.0',
  exportedAt: '2027-01-15T12:00:00.000Z',
} as const

const savedAt = (day: number) => `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`
const version = (day: number, change: object = {}) => ({
  savedAt: savedAt(day),
  reason: 'restore' as const,
  plan: { ...plan, revision: day },
  ...change,
})

/** One of each kind that no version of the app could restore. */
const UNOPENABLE = [
  version(21, { plan: damaged }),
  version(22, { savedAt: 'yesterday' }),
  version(23, { reason: 'other' }),
  version(24, { plan: undefined }),
]

async function load() {
  const app = await tab()
  return { ...app, ...(await import('@/features/firelab/services/backupText')) }
}

/** The stored data module of a freshly loaded tab, which has not opened the database. */
async function reader() {
  await tab()
  return (await import('@/data/storedData')).readStoredData
}

function read(text: string) {
  const result = readBackup(text)
  if (!result.ok) throw new Error(result.reason)
  return result.backup
}

afterEach(async () => {
  vi.restoreAllMocks()
  await closeAndDeleteAll()
})

describe('reading what is stored', () => {
  test('gives nothing where there is no database, and makes none', async () => {
    const readStoredData = await reader()

    expect(await readStoredData()).toBeNull()

    expect(await databaseNames()).toEqual([])
  })

  test('leaves the released database at its version', async () => {
    await rawPut(plan, 10)
    const readStoredData = await reader()

    expect(await readStoredData()).toEqual({ plans: [plan], versions: [] })

    expect(await nativeVersion()).toBe(10)
    expect(await databaseNames()).toEqual(['futurelab'])
  })

  test('returns a newer database as it is, and changes nothing in it', async () => {
    const record = { ...plan, schemaVersion: NEWER_FORMAT, somethingNew: [1, 2] }
    await rawPut(record, NEWER_DATABASE)
    await rawVersions([{ savedAt: savedAt(1), reason: 'sync', plan: record, note: 'new' }])
    const before = await tables()
    const readStoredData = await reader()

    expect(await readStoredData()).toEqual(before)

    expect(await tables()).toEqual(before)
    expect(await nativeVersion()).toBe(NEWER_DATABASE)
  })

  test('returns a damaged record as it is, and changes nothing', async () => {
    await rawPut(damaged, CURRENT_DATABASE)
    await rawVersions([version(1, { plan: 'damaged too' })])
    const before = await tables()
    const readStoredData = await reader()

    expect(await readStoredData()).toEqual(before)

    expect(await tables()).toEqual(before)
  })

  test('does not stand in the way of a later deletion', async () => {
    await rawPut(plan, CURRENT_DATABASE)
    const readStoredData = await reader()
    await readStoredData()

    const blocked = vi.fn()
    const request = indexedDB.deleteDatabase('futurelab')
    request.onblocked = blocked
    await done(request)

    expect(blocked).not.toHaveBeenCalled()
  })
})

describe('the text of a backup file', () => {
  async function withPlan(versions: object[] = []) {
    const app = await load()
    await app.openStorage()
    await app.createPlan(plan)
    await rawVersions(versions)
    return { app, stored: (await app.readPlan())! }
  }

  test('holds the plan, the earlier versions and the settings, and reads back', async () => {
    const { app, stored } = await withPlan([version(1), version(2)])

    const source = (await app.backupText())!

    expect(source.plan).toEqual({ id: stored.id, revision: stored.revision })
    const backup = read(source.write('full', about))
    expect(backup.plans).toEqual([stored])
    expect(backup.versions).toEqual([version(2), version(1)])
    expect(backup.settings).toEqual(about.settings)
    expect(backup.exportedAt).toBe(about.exportedAt)
  })

  test('holds only the plan in a single-plan file', async () => {
    const { app, stored } = await withPlan([version(1)])

    const backup = read((await app.backupText())!.write('plan', about))

    expect(backup).toMatchObject({ kind: 'plan', plans: [stored], versions: [], settings: null })
  })

  test('leaves out every version that would get the file refused, and restores', async () => {
    const newer = version(20, { plan: { ...plan, schemaVersion: NEWER_FORMAT } })
    const { app } = await withPlan([version(1), ...UNOPENABLE, newer])

    const backup = read((await app.backupText())!.write('full', about))

    // A newer plan in a database this version can write to would make the file unreadable here.
    expect(backup.versions).toEqual([version(1)])
  })

  test(`holds the newest ${MAX_VERSIONS} versions when more are stored`, async () => {
    const days = Array.from({ length: MAX_VERSIONS + 3 }, (_, index) => index + 1)
    const { app } = await withPlan(days.map((day) => version(day)))

    const backup = read((await app.backupText())!.write('full', about))

    expect(backup.versions.map((each) => each.savedAt)).toEqual(days.reverse().slice(0, MAX_VERSIONS).map(savedAt))
  })

  test('is nothing when no plan is stored', async () => {
    const app = await load()
    await app.openStorage()

    expect(await app.backupText()).toBeNull()
  })

  test('holds a newer plan as it is stored, and is not noted as a backup', async () => {
    const record = { ...plan, schemaVersion: NEWER_FORMAT }
    await rawPut(record, CURRENT_DATABASE)
    await rawVersions([version(1, { reason: 'sync', plan: record }), version(2), ...UNOPENABLE])
    const before = await tables()
    const app = await load()
    await app.openStorage()
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })

    const source = (await app.backupText())!

    expect(source.plan).toBeNull()
    const written = source.write('full', about)
    expect(JSON.parse(written).plans).toEqual([record])
    expect(JSON.parse(written).versions).toEqual([version(2), version(1, { reason: 'sync', plan: record })])
    // A newer version of the app can take it, and this one says why it cannot.
    expect(readBackup(written)).toEqual({ ok: false, reason: 'newer' })
    expect(await tables()).toEqual(before)
  })

  test('restores from a newer database whose plan is still in this format', async () => {
    await rawPut(plan, NEWER_DATABASE)
    const days = Array.from({ length: MAX_VERSIONS + 2 }, (_, index) => index + 1)
    await rawVersions([...days.map((day) => version(day)), ...UNOPENABLE])
    const app = await load()
    await app.openStorage()

    const backup = read((await app.backupText())!.write('full', about))

    expect(backup.plans).toEqual([plan])
    expect(backup.versions).toHaveLength(MAX_VERSIONS)
    expect(backup.versions[0]).toEqual(version(MAX_VERSIONS + 2))
    expect(await nativeVersion()).toBe(NEWER_DATABASE)
  })

  test('is still written after another tab has upgraded the database', async () => {
    const { app, stored } = await withPlan()
    ;(await connect(indexedDB.open('futurelab', NEWER_DATABASE))).close()
    await vi.waitFor(() => expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' }))

    const backup = read((await app.backupText())!.write('full', about))

    expect(backup.plans).toEqual([stored])
    expect(await nativeVersion()).toBe(NEWER_DATABASE)
  })
})

describe('a copy of data that cannot be opened', () => {
  test('holds every record, damaged ones included, and changes nothing', async () => {
    await rawPut(damaged, CURRENT_DATABASE)
    await rawVersions([version(1), ...UNOPENABLE])
    const before = await tables()
    const app = await load()

    const source = (await app.storedCopyText())!

    expect(source.plan).toBeNull()
    const written = JSON.parse(source.write('full', about)) as { plans: PlanDoc[]; versions: object[] }
    expect(written.plans).toEqual([damaged])
    expect(written.versions).toHaveLength(1 + UNOPENABLE.length)
    expect(written.versions[1]).toEqual(JSON.parse(JSON.stringify(UNOPENABLE[0])))
    expect(await tables()).toEqual(before)
  })

  test('is nothing when nothing is stored', async () => {
    const app = await load()

    expect(await app.storedCopyText()).toBeNull()
    ;(await rawDatabase(CURRENT_DATABASE)).close()
    expect(await app.storedCopyText()).toBeNull()
  })
})

test('writes the day and the time of a stored moment on this clock', () => {
  const time = new Date(2027, 2, 14, 14, 5).toISOString()

  expect(formatDate(time)).toBe('March 14, 2027')
  expect(formatDateTime(time)).toMatch(/^March 14, 2027, 2:05\sPM$/)
})
