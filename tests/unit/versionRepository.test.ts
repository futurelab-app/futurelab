import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { migratePlan } from '@/domain/planMigrations'
import { CURRENT_DATABASE, rawDatabase, rawPut, rawVersions, tables } from './database'
import { NEWER_FORMAT } from './newer'
import { starter } from './plans'
import { closeAndDeleteAll, nativeVersion, tab } from './tabs'

const fixture = () =>
  JSON.parse(readFileSync(new URL('../fixtures/plan-format-1.json', import.meta.url), 'utf8')) as PlanDoc

const upgraded = () => {
  const result = migratePlan(fixture())
  if (result.status !== 'current') throw new Error(result.status)
  return result.plan
}

/** The version of the database that the released app made. */
const RELEASED = 10

const starterPlan = () => starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })

async function load() {
  const app = await tab()
  return { ...app, ...(await import('@/data/versionRepository')) }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await closeAndDeleteAll()
})

describe('a database made by the released version', () => {
  test('opens as version 2 with its plan readable, stored as it was, and no versions', async () => {
    await rawPut(fixture(), RELEASED)
    const app = await load()

    await app.openStorage()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
    expect(await app.readPlan()).toEqual(upgraded())
    expect(await app.readVersions()).toEqual([])
    expect(await nativeVersion()).toBe(CURRENT_DATABASE)
    expect(await tables()).toEqual({ plans: [fixture()], versions: [] })
  })

  test('upgrades with its plan intact once an older tab that holds it has closed', async () => {
    await rawPut(fixture(), RELEASED)
    const olderTab = await rawDatabase()
    const app = await load()

    const opening = app.openStorage()
    await vi.waitFor(() => expect(app.getStorageState()).toEqual({ status: 'blocked' }))
    olderTab.close()
    await opening

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
    expect(await tables()).toEqual({ plans: [fixture()], versions: [] })
    expect(await nativeVersion()).toBe(CURRENT_DATABASE)
  })
})

describe('reading earlier versions', () => {
  test('lists them newest first, each in the current format', async () => {
    const app = await load()
    await app.createPlan(starterPlan())
    await rawVersions([
      { savedAt: '2026-01-02T00:00:00.000Z', reason: 'restart', plan: starterPlan() },
      { savedAt: '2026-03-01T00:00:00.000Z', reason: 'restore', plan: fixture() },
      { savedAt: '2026-02-01T00:00:00.000Z', reason: 'startOver', plan: starterPlan() },
    ])

    expect(await app.readVersions()).toEqual([
      { seq: 2, savedAt: '2026-03-01T00:00:00.000Z', reason: 'restore', plan: upgraded() },
      { seq: 3, savedAt: '2026-02-01T00:00:00.000Z', reason: 'startOver', plan: starterPlan() },
      { seq: 1, savedAt: '2026-01-02T00:00:00.000Z', reason: 'restart', plan: starterPlan() },
    ])
  })

  test('lists a version that cannot be opened with its date and reason, without a plan', async () => {
    const app = await load()
    await app.createPlan(starterPlan())
    await rawVersions([
      { savedAt: '2026-01-01T00:00:00.000Z', reason: 'restore', plan: { ...starterPlan(), accounts: 'damaged' } },
      {
        savedAt: '2026-01-02T00:00:00.000Z',
        reason: 'recovery',
        plan: { ...starterPlan(), schemaVersion: NEWER_FORMAT },
      },
    ])
    const before = await tables()

    expect(await app.readVersions()).toEqual([
      { seq: 2, savedAt: '2026-01-02T00:00:00.000Z', reason: 'recovery', plan: null },
      { seq: 1, savedAt: '2026-01-01T00:00:00.000Z', reason: 'restore', plan: null },
    ])
    expect(await tables()).toEqual(before)
  })
})
