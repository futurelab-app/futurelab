import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { migratePlan } from '@/domain/planMigrations'
import type { PlanVersion } from '@/domain/planVersion'
import { simulatePlan } from '@/engines/projection/simulate'
import { CURRENT_DATABASE, rawDatabase, rawPut, rawVersions, tables } from './database'
import { NEWER_DATABASE, NEWER_FORMAT } from './newer'
import { starter } from './plans'
import { closeAndDeleteAll, done, nativeVersion, tab } from './tabs'

const fixture = () =>
  JSON.parse(readFileSync(new URL('../fixtures/plan-format-1.json', import.meta.url), 'utf8')) as PlanDoc

const starterPlan = () => starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })

const renamed = (plan: PlanDoc, name: string): PlanDoc => ({
  ...plan,
  accounts: plan.accounts.map((account, index) => (index === 0 ? { ...account, name } : account)),
})

/** A stored plan also says when it was written. */
const written = (plan: PlanDoc) => ({ ...plan, changedAt: expect.any(String) })

/** Every stored record as text, so that any change at all shows. */
async function stored(): Promise<string> {
  const database = await rawDatabase()
  const records = await done(database.transaction('plans').objectStore('plans').getAll())
  database.close()
  return JSON.stringify(records)
}

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await closeAndDeleteAll()
})

describe('saving', () => {
  test('two saves from the same revision: one lands and the other gets the latest plan', async () => {
    const first = await tab()
    const second = await tab()
    const plan = starterPlan()
    await first.createPlan(plan)

    const results = await Promise.all([
      first.savePlan(renamed(plan, 'First'), 1),
      second.savePlan(renamed(plan, 'Second'), 1),
    ])

    const saved = results.filter((result) => result.ok)
    expect(saved).toHaveLength(1)
    const winner = saved[0]!.plan
    expect(winner.revision).toBe(2)
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, reason: 'conflict', latest: winner })
    expect(await first.readPlan()).toEqual(winner)
  })

  test('repeating a save that already landed is out of date and changes nothing', async () => {
    const app = await tab()
    const plan = starterPlan()
    await app.createPlan(plan)
    const change = renamed(plan, 'Wallet')

    const once = await app.savePlan(change, 1)
    const before = await stored()
    const again = await app.savePlan(change, 1)

    expect(once).toEqual({ ok: true, plan: written({ ...change, revision: 2 }) })
    expect(again).toEqual({ ok: false, reason: 'conflict', latest: written({ ...change, revision: 2 }) })
    expect(await stored()).toBe(before)
  })

  test('a plan that is no longer stored is not brought back by a save', async () => {
    const app = await tab()

    expect(await app.savePlan(starterPlan(), 1)).toEqual({ ok: false, reason: 'conflict', latest: null })
    expect(await stored()).toBe('[]')
  })

  test('a change that breaks the format is not written', async () => {
    const app = await tab()
    const plan = starterPlan()
    await app.createPlan(plan)
    const before = await stored()

    expect(await app.savePlan(renamed(plan, ''), 1)).toEqual({ ok: false, reason: 'failed' })
    expect(await stored()).toBe(before)
  })

  test('a full disk fails the save and leaves the stored plan as it was', async () => {
    const app = await tab()
    const plan = starterPlan()
    await app.createPlan(plan)
    const before = await stored()

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    const result = await app.savePlan(renamed(plan, 'Wallet'), 1)
    vi.restoreAllMocks()

    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(await stored()).toBe(before)
  })

  test('two tabs submitting at once create one plan', async () => {
    const first = await tab()
    const second = await tab()

    const results = await Promise.allSettled([
      first.createPlan(starterPlan()),
      second.createPlan({ ...starterPlan(), id: 'other' }),
    ])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(JSON.parse(await stored())).toHaveLength(1)
  })

  test('asks the browser to keep the data after the first plan, and ignores a refusal', async () => {
    const persist = vi.fn().mockRejectedValue(new Error('refused'))
    vi.stubGlobal('navigator', { storage: { persist } })
    const app = await tab()

    await app.createPlan(starterPlan())

    expect(persist).toHaveBeenCalledTimes(1)
  })

  test.each(['Épargne d’été 🏖️', 'חיסכון ליום גשום', 'مدخرات العائلة'])(
    'the name %s comes back unchanged',
    async (name) => {
      const app = await tab()
      const plan = starterPlan()
      await app.createPlan(renamed(plan, name))
      expect((await app.readPlan())?.accounts[0]?.name).toBe(name)

      await app.savePlan(renamed(plan, `${name} 2`), 1)
      expect((await app.readPlan())?.accounts[0]?.name).toBe(`${name} 2`)
    },
  )
})

describe('data from a newer version', () => {
  test('a newer plan format that still fits can be read but never saved', async () => {
    await rawPut({ ...starterPlan(), schemaVersion: NEWER_FORMAT }, 10)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
    expect(await app.readPlan()).toEqual(starterPlan())
    expect(await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)).toEqual({ ok: false, reason: 'readOnly' })
    expect(await stored()).toBe(before)
  })

  test('a newer plan format that does not fit is unreadable and never saved', async () => {
    await rawPut({ ...starterPlan(), schemaVersion: NEWER_FORMAT, goals: [] }, 10)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState().status).toBe('unreadable')
    expect(await app.savePlan(starterPlan(), 1)).toEqual({ ok: false, reason: 'readOnly' })
    await expect(app.createPlan(starterPlan())).rejects.toThrow()
    expect(await stored()).toBe(before)
  })

  test('a database opened by newer code is read-only and left at its version', async () => {
    await rawPut(starterPlan(), NEWER_DATABASE)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
    expect(await app.readPlan()).toEqual(starterPlan())
    expect(await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)).toEqual({ ok: false, reason: 'readOnly' })
    await expect(app.createPlan({ ...starterPlan(), id: 'other' })).rejects.toThrow()
    expect(await stored()).toBe(before)
    expect(await nativeVersion()).toBe(NEWER_DATABASE)
  })

  test('a newer database without a plan this version can find is not taken for an empty one', async () => {
    ;(await rawDatabase(NEWER_DATABASE)).close()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState().status).toBe('unreadable')
    await expect(app.createPlan(starterPlan())).rejects.toThrow()
    expect(await stored()).toBe('[]')
  })

  test('a newer plan written by another tab turns later reads read-only', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })

    await rawPut({ ...starterPlan(), schemaVersion: NEWER_FORMAT })
    await app.readPlanForScreen()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
  })
})

describe('a database upgraded while this tab was put away', () => {
  /** A browser closes the connection of a page it keeps for going back, which may open it again later. */
  async function putAway() {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()
    app.db.close({ disableAutoOpen: false })
    return app
  }

  test('turns later reads read-only', async () => {
    const app = await putAway()
    ;(await rawDatabase(NEWER_DATABASE)).close()

    await expect(app.readPlanForScreen()).resolves.toEqual(written(starterPlan()))
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
  })

  test('is not taken for an empty app when the plan has moved', async () => {
    const app = await putAway()
    const newer = await rawDatabase(NEWER_DATABASE)
    await done(newer.transaction('plans', 'readwrite').objectStore('plans').clear())
    newer.close()

    await app.readPlanForScreen()

    expect(app.getStorageState().status).toBe('unreadable')
  })
})

describe('a plan that cannot be read', () => {
  const damaged = () => ({ ...starterPlan(), accounts: 'PRIVATE-4321' })

  test('is reported without its values and stays exactly as it was', async () => {
    await rawPut(damaged(), 10)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    const state = app.getStorageState()
    expect(state.status).toBe('unreadable')
    expect(JSON.stringify(state)).not.toContain('4321')
    expect(await app.savePlan(starterPlan(), 1)).toEqual({ ok: false, reason: 'failed' })
    await expect(app.createPlan({ ...starterPlan(), id: 'other' })).rejects.toThrow()
    expect(await stored()).toBe(before)
  })

  test('on a later read changes the state instead of failing the screen', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()

    await rawPut(damaged())

    await expect(app.readPlanForScreen()).resolves.toEqual(written(starterPlan()))
    expect(app.getStorageState().status).toBe('unreadable')
  })

  const failReads = (times: number) => {
    const getAll = IDBObjectStore.prototype.getAll
    let left = times
    return vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (left-- > 0) throw new DOMException('Connection to storage was lost.', 'UnknownError')
      return getAll.apply(this, args)
    })
  }

  test('is not reported when storage fails once and the next read works', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()
    const reads = failReads(1)

    await expect(app.readPlanForScreen()).resolves.toEqual(written(starterPlan()))

    expect(reads).toHaveBeenCalledTimes(2)
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
  })

  test('because storage keeps failing is reported as storage, with nothing said about the plan', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()
    failReads(Infinity)

    await app.readPlanForScreen()

    expect(app.getStorageState()).toEqual({ status: 'unavailable', detail: 'UnknownError' })
  })

  test('and was never read gives screens nothing, not an empty plan', async () => {
    await rawPut(damaged(), 10)
    const app = await tab()

    await expect(app.readPlanForScreen()).resolves.toBeUndefined()
    expect(app.getStorageState().status).toBe('unreadable')
  })
})

describe('storage state', () => {
  test('starts as opening and tells subscribers when it is ready', async () => {
    const app = await tab()
    const seen: string[] = []
    app.subscribeStorageState(() => seen.push(app.getStorageState().status))
    expect(app.getStorageState()).toEqual({ status: 'opening' })

    await app.openStorage()

    expect(seen).toEqual(['ready'])
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
    expect(app.hasPlanOnScreen()).toBe(false)
  })

  test('blocked storage is unavailable until a retry succeeds', async () => {
    const app = await tab()
    const refuse = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('No.', 'SecurityError')
    })

    await app.openStorage()
    expect(app.getStorageState()).toEqual({ status: 'unavailable', detail: 'SecurityError' })
    await app.retryStorage()
    expect(app.getStorageState().status).toBe('unavailable')

    refuse.mockRestore()
    await app.retryStorage()
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
  })

  test('a failed upgrade is unreadable and leaves the database alone', async () => {
    ;(await rawDatabase(5, 'name')).close()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState().status).toBe('unreadable')
    expect(await nativeVersion()).toBe(5)
  })

  test('waits while another tab holds an older version open, then continues by itself', async () => {
    const older = await rawDatabase(5)
    const app = await tab()

    const opening = app.openStorage()
    await vi.waitFor(() => expect(app.getStorageState()).toEqual({ status: 'blocked' }))
    older.close()
    await opening

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
  })

  test('a database upgraded by another tab stays closed', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()

    ;(await rawDatabase(NEWER_DATABASE)).close()

    expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' })
    await expect(app.readPlanForScreen()).resolves.toEqual(written(starterPlan()))
    expect(app.hasPlanOnScreen()).toBe(true)
    expect(await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)).toEqual({ ok: false, reason: 'failed' })
    expect(app.db.isOpen()).toBe(false)
    expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' })
  })

  test('a database deleted by another tab is not made again', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())
    await app.openStorage()

    await done(indexedDB.deleteDatabase('futurelab'))

    await vi.waitFor(() => expect(app.getStorageState()).toEqual({ status: 'deletedElsewhere' }))
    await app.readPlanForScreen()
    await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)
    expect(await nativeVersion()).toBeUndefined()
    expect(app.getStorageState()).toEqual({ status: 'deletedElsewhere' })
  })
})

describe('saved plan format 1', () => {
  test('upgrades and projects to its end', () => {
    const result = migratePlan(fixture())
    expect(result.status).toBe('current')
    if (result.status !== 'current') return

    const outcome = simulatePlan(result.plan)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // Born May 1988 and planned to age 92, from January 2027.
    expect(outcome.projection.months).toHaveLength(12 * 2080 + 4 - 12 * 2027)
  })

  test('uses every kind of date, frequency and growth', () => {
    const { incomes, expenses } = fixture()
    const items = [...incomes, ...expenses]
    const distinct = (values: string[]) => [...new Set(values)].sort()

    expect(distinct(items.flatMap((item) => [item.start.at, item.end.at]))).toEqual([
      'age',
      'month',
      'planEnd',
      'planStart',
      'retirement',
    ])
    expect(distinct(items.map((item) => item.frequency))).toEqual(['biweekly', 'monthly', 'once', 'weekly', 'yearly'])
    expect(distinct(incomes.map((item) => item.growth.kind))).toEqual([
      'custom',
      'inflation',
      'none',
      'planSalaryGrowth',
    ])
    expect(distinct(expenses.map((item) => item.growth.kind))).toEqual(['custom', 'none', 'planExpenseGrowth'])
  })
})

describe('what makes a stored plan unreadable', () => {
  type Loose = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

  const cases: [string, (plan: Loose) => void][] = [
    ['a name over 60 characters', (plan) => (plan.accounts[0].name = 'x'.repeat(61))],
    ['an empty name', (plan) => (plan.expenses[0].name = '')],
    ['an unknown expense category', (plan) => (plan.expenses[0].category = 'Pets')],
    ['two accounts with one id', (plan) => (plan.accounts[1].id = plan.accounts[0].id)],
    ['two incomes with one id', (plan) => (plan.incomes[1].id = plan.incomes[0].id)],
    ['two expenses with one id', (plan) => (plan.expenses[1].id = plan.expenses[0].id)],
    ['an account with an unknown owner', (plan) => (plan.accounts[0].ownerId = 'nobody')],
    ['an income with an unknown owner', (plan) => (plan.incomes[0].ownerId = 'nobody')],
    ['a date for an unknown member', (plan) => (plan.expenses[1].start.memberId = 'nobody')],
    ['an unknown field', (plan) => (plan.note = 'hello')],
    ['an unknown field inside an item', (plan) => (plan.incomes[0].note = 'hello')],
    ['no format number', (plan) => delete plan.schemaVersion],
    ['a format number before the first', (plan) => (plan.schemaVersion = 0)],
  ]

  test.each(cases)('%s', (_name, damage) => {
    const plan = fixture() as Loose
    damage(plan)

    expect(migratePlan(plan)).toEqual({ status: 'unreadable' })
  })

  test('a name of exactly 60 characters is kept', () => {
    expect(migratePlan(renamed(fixture(), 'x'.repeat(60))).status).toBe('current')
  })

  test.each([undefined, null, 'plan', 4, []])('%j in place of a plan', (value) => {
    expect(migratePlan(value)).toEqual({ status: 'unreadable' })
  })
})

/** Only the clock is faked: the database runs on timers of its own. */
function setClock(time: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(time))
}

const NOW = '2027-03-01T12:00:00.000Z'
const EARLIER = '2027-01-01T00:00:00.000Z'
const LATER = '2030-01-01T00:00:00.000Z'

const version = (name: string, savedAt: string, reason: PlanVersion['reason'] = 'restore'): PlanVersion => ({
  savedAt,
  reason,
  plan: renamed(starterPlan(), name),
})

/** Versions numbered from the oldest, a day apart. */
const older = (count: number): PlanVersion[] =>
  Array.from({ length: count }, (_, index) =>
    version(`Old ${index}`, `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`),
  )

const incoming = () => renamed({ ...starterPlan(), id: 'incoming', revision: 1 }, 'Incoming')

type Stored = PlanVersion & { seq: number }

const nameOf = (plan: unknown) => (plan as PlanDoc).accounts[0]!.name

const storedVersions = async () => (await tables()).versions as Stored[]

/** A tab whose stored plan has the given versions. */
async function withVersions(versions: PlanVersion[] = []) {
  const app = await tab()
  await app.createPlan(starterPlan())
  if (versions.length) await rawVersions(versions)
  return app
}

const expected = { id: starterPlan().id, revision: 1 }

describe('replacing the plan', () => {
  test('keeps the old plan with its reason and time, and counts the revision on from the stored one', async () => {
    setClock(EARLIER)
    const app = await withVersions()
    const old = await app.readPlan()
    setClock(NOW)

    const result = await app.replacePlan({ ...incoming(), revision: 77 }, { reason: 'restart', expected })

    const plan = { ...incoming(), revision: 2, changedAt: NOW }
    expect(result).toEqual({ ok: true, plan, kept: 1 })
    expect(await tables()).toEqual({
      plans: [plan],
      versions: [{ seq: 1, savedAt: NOW, reason: 'restart', plan: old }],
    })
  })

  test.each([0, 1, 40])('never takes the revision %i from the incoming plan below the stored one', async (revision) => {
    const app = await withVersions()
    for (const name of ['a', 'b', 'c'])
      await app.savePlan(renamed(starterPlan(), name), (await app.readPlan())!.revision)

    const result = await app.replacePlan(
      { ...incoming(), revision: Math.max(revision, 1) },
      { reason: 'restore', expected: { ...expected, revision: 4 } },
    )

    expect(result.ok && result.plan.revision).toBe(5)
  })

  test('with ten versions stored, drops the oldest and keeps the new copy first', async () => {
    setClock(NOW)
    const app = await withVersions(older(10))

    const result = await app.replacePlan(incoming(), { reason: 'restore', expected })

    const versions = await storedVersions()
    expect(versions).toHaveLength(10)
    expect(versions.map((item) => nameOf(item.plan))).not.toContain('Old 0')
    expect(versions.find((item) => item.seq === (result.ok && result.kept))).toMatchObject({ savedAt: NOW })
    const { readVersions } = await import('@/data/versionRepository')
    expect((await readVersions()).map((item) => nameOf(item.plan))).toEqual([
      'Cash',
      ...[9, 8, 7, 6, 5, 4, 3, 2, 1].map((index) => `Old ${index}`),
    ])
  })

  test('joins versions from a backup with the stored ones by date', async () => {
    setClock(NOW)
    const app = await withVersions([version('Here 1', '2026-02-01T00:00:00.000Z'), version('Here 2', EARLIER)])

    await app.replacePlan(incoming(), {
      reason: 'restore',
      expected,
      addVersions: [version('File 1', '2026-06-01T00:00:00.000Z'), version('File 2', '2025-06-01T00:00:00.000Z')],
    })

    const { readVersions } = await import('@/data/versionRepository')
    expect((await readVersions()).map((item) => nameOf(item.plan))).toEqual([
      'Cash',
      'Here 2',
      'File 1',
      'Here 1',
      'File 2',
    ])
  })

  test('keeps the copy of the current plan even when every other version is dated later than now', async () => {
    setClock(NOW)
    const app = await withVersions(Array.from({ length: 10 }, (_, index) => version(`Here ${index}`, LATER)))

    const result = await app.replacePlan(incoming(), {
      reason: 'restore',
      expected,
      addVersions: Array.from({ length: 10 }, (_, index) => version(`File ${index}`, LATER)),
    })

    const versions = await storedVersions()
    expect(versions).toHaveLength(10)
    expect(versions.find((item) => item.seq === (result.ok && result.kept))).toMatchObject({
      savedAt: NOW,
      plan: { id: starterPlan().id },
    })
  })

  describe('when several versions share one time', () => {
    test('drops the one stored first, never the copy just made', async () => {
      setClock(NOW)
      const app = await withVersions(Array.from({ length: 10 }, (_, index) => version(`Same ${index}`, NOW)))

      const result = await app.replacePlan(incoming(), { reason: 'restore', expected })

      const versions = await storedVersions()
      expect(versions.map((item) => nameOf(item.plan))).toEqual([
        ...Array.from({ length: 9 }, (_, index) => `Same ${index + 1}`),
        'Cash',
      ])
      expect(versions.at(-1)!.seq).toBe(result.ok && result.kept)
    })

    test('keeps the copy among many added versions of that time, which keep the order they came in', async () => {
      setClock(NOW)
      const app = await withVersions()

      const result = await app.replacePlan(incoming(), {
        reason: 'restore',
        expected,
        addVersions: Array.from({ length: 15 }, (_, index) => version(`File ${index}`, NOW)),
      })

      const versions = await storedVersions()
      expect(versions).toHaveLength(10)
      expect(versions.some((item) => item.seq === (result.ok && result.kept))).toBe(true)
      const { readVersions } = await import('@/data/versionRepository')
      expect((await readVersions()).map((item) => nameOf(item.plan)).filter((name) => name !== 'Cash')).toEqual(
        Array.from({ length: 9 }, (_, index) => `File ${index}`),
      )
    })

    test('replacing again and again keeps the last ten, newest first', async () => {
      setClock(NOW)
      const app = await withVersions()

      for (let turn = 1; turn <= 15; turn++) {
        const current = (await app.readPlan())!
        const result = await app.replacePlan(renamed(current, `Turn ${turn}`), {
          reason: 'restart',
          expected: { id: current.id, revision: current.revision },
        })
        expect(result.ok).toBe(true)
      }

      const { readVersions } = await import('@/data/versionRepository')
      expect((await readVersions()).map((item) => nameOf(item.plan))).toEqual(
        Array.from({ length: 10 }, (_, index) => `Turn ${14 - index}`),
      )
    })
  })

  describe('versions that are already stored', () => {
    test('are not added twice, while one that differs in time, reason or plan is', async () => {
      const stored = version('Kept', EARLIER)
      const app = await withVersions([stored])

      await app.replacePlan(incoming(), {
        reason: 'restore',
        expected,
        addVersions: [
          stored,
          version('Kept', LATER),
          version('Kept', EARLIER, 'restart'),
          version('Other', EARLIER),
          version('Other', EARLIER),
        ],
      })

      expect((await storedVersions()).map((item) => [nameOf(item.plan), item.savedAt, item.reason]).sort()).toEqual([
        ['Cash', expect.any(String), 'restore'],
        ['Kept', EARLIER, 'restart'],
        ['Kept', EARLIER, 'restore'],
        ['Kept', LATER, 'restore'],
        ['Other', EARLIER, 'restore'],
      ])
    })

    test('can be handed back as read, with their numbers, without repeating or overwriting any', async () => {
      const app = await withVersions(older(3))
      const { readVersions } = await import('@/data/versionRepository')
      const read = (await readVersions()).map((item) => ({ ...item, plan: item.plan! }))
      const before = await storedVersions()

      const result = await app.replacePlan(incoming(), { reason: 'restore', expected, addVersions: read })

      expect(result.ok).toBe(true)
      const after = await storedVersions()
      expect(after).toHaveLength(4)
      expect(after.slice(0, 3)).toEqual(before)
    })
  })

  test('a version that breaks the format stops the whole replacement', async () => {
    const app = await withVersions(older(2))
    const before = await tables()

    const result = await app.replacePlan(incoming(), {
      reason: 'restore',
      expected,
      addVersions: [{ ...version('Bad', EARLIER), plan: renamed(starterPlan(), '') }],
    })

    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(await tables()).toEqual(before)
  })

  test('an incoming plan that breaks the format is not written', async () => {
    const app = await withVersions(older(2))
    const before = await tables()

    expect(await app.replacePlan(renamed(incoming(), ''), { reason: 'restore', expected })).toEqual({
      ok: false,
      reason: 'failed',
    })
    expect(await tables()).toEqual(before)
  })
})

/** Records every write to the database, and makes one of them fail in the way asked. */
function watchWrites(fail?: { at: number; how: 'refused' | 'aborted' }) {
  const writes: string[] = []
  for (const method of ['add', 'put', 'delete', 'clear'] as const) {
    const write = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, method as 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: unknown[]
    ) {
      const here = writes.push(`${this.name}.${method}`) - 1 === fail?.at
      if (here && fail.how === 'refused') throw new DOMException('Full.', 'QuotaExceededError')
      const request = write.apply(this, args) as IDBRequest<IDBValidKey>
      if (here) this.transaction.abort()
      return request
    })
  }
  return writes
}

/** Every write of a replacement that keeps a copy, adds a version from a file and drops two. */
const WRITES = ['versions.add', 'versions.add', 'versions.delete', 'versions.delete', 'plans.clear', 'plans.add']

describe('a replacement that fails part way', () => {
  const replacement = { reason: 'restore', expected, addVersions: [version('File', LATER)] } as const

  test('makes exactly these writes when nothing fails', async () => {
    const app = await withVersions(older(10))
    const writes = watchWrites()

    expect((await app.replacePlan(incoming(), replacement)).ok).toBe(true)

    expect(writes).toEqual(WRITES)
  })

  const cases = WRITES.flatMap((name, at) =>
    (['refused', 'aborted'] as const).map((how) => [at + 1, name, how, at] as const),
  )

  test.each(cases)('at write %i (%s, %s) leaves both tables as they were', async (_number, name, how, at) => {
    const app = await withVersions(older(10))
    const before = await tables()
    const writes = watchWrites({ at, how })

    const result = await app.replacePlan(incoming(), replacement)
    vi.restoreAllMocks()

    expect(writes[at]).toBe(name)
    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(await tables()).toEqual(before)
    expect((await app.replacePlan(incoming(), replacement)).ok).toBe(true)
  })

  test('leaves no plan behind when the first plan cannot be added', async () => {
    const app = await tab()
    watchWrites({ at: 1, how: 'refused' })

    const result = await app.replacePlan(incoming(), {
      reason: 'restore',
      expected: null,
      addVersions: [version('File', EARLIER)],
    })
    vi.restoreAllMocks()

    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(await tables()).toEqual({ plans: [], versions: [] })
  })

  test('shows every reader a plan, before, during and after', async () => {
    const app = await withVersions(older(10))
    const database = await rawDatabase()
    const seen: number[] = []
    let finished = false

    const replacing = app.replacePlan(incoming(), replacement).finally(() => (finished = true))
    while (!finished) seen.push(await done(database.transaction('plans').objectStore('plans').count()))
    await replacing

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((count) => count === 1)).toBe(true)
  })
})

describe('a replacement of a plan that has changed', () => {
  test.each([
    ['another revision', { ...expected, revision: 2 }],
    ['another plan', { ...expected, id: 'other' }],
    ['no plan', null],
  ])('is a conflict and writes nothing when %s was expected', async (_name, looked) => {
    const app = await withVersions(older(2))
    const before = await tables()
    const writes = watchWrites()

    const result = await app.replacePlan(incoming(), { reason: 'restore', expected: looked })

    expect(result).toEqual({ ok: false, reason: 'conflict', latest: await app.readPlan() })
    expect(writes).toEqual([])
    expect(await tables()).toEqual(before)
  })

  test('is a conflict when a plan was expected and none is stored', async () => {
    const app = await tab()

    expect(await app.replacePlan(incoming(), { reason: 'restore', expected })).toEqual({
      ok: false,
      reason: 'conflict',
      latest: null,
    })
    expect(await tables()).toEqual({ plans: [], versions: [] })
  })

  test('adds the plan and makes no version when nothing was stored or expected', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { storage: { persist } })
    setClock(NOW)
    const app = await tab()

    const result = await app.replacePlan({ ...incoming(), revision: 9 }, { reason: 'restore', expected: null })

    const plan = { ...incoming(), revision: 1, changedAt: NOW }
    expect(result).toEqual({ ok: true, plan, kept: null })
    expect(await tables()).toEqual({ plans: [plan], versions: [] })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  test('keeps at most ten of the versions added with a first plan', async () => {
    const app = await tab()

    await app.replacePlan(incoming(), { reason: 'restore', expected: null, addVersions: older(12) })

    expect((await storedVersions()).map((item) => nameOf(item.plan))).not.toContain('Old 1')
    expect(await storedVersions()).toHaveLength(10)
  })
})

describe('a replacement that must not happen', () => {
  const restore = { reason: 'restore', expected } as const

  test.each([
    ['a newer database', async () => (await rawDatabase(NEWER_DATABASE)).close(), 'readOnly'],
    ['a newer plan format', () => rawPut({ ...starterPlan(), schemaVersion: NEWER_FORMAT }), 'readOnly'],
    ['a stored plan that cannot be read', () => rawPut({ ...starterPlan(), accounts: 'damaged' }), 'failed'],
  ])('over %s writes nothing', async (_name, arrange, reason) => {
    const app = await withVersions(older(2))
    await app.openStorage()
    await arrange()
    const before = await tables()
    // A newer database closes this tab's connection, as it would in the browser.
    const later = await tab()

    expect(await later.replacePlan(incoming(), restore)).toEqual({ ok: false, reason })
    expect(await tables()).toEqual(before)
  })
})

describe('when the plan was last written', () => {
  test('is the time of creating, saving and replacing, and a refused write changes nothing', async () => {
    const app = await tab()

    setClock(EARLIER)
    await app.createPlan(starterPlan())
    expect((await app.readPlan())!.changedAt).toBe(EARLIER)

    setClock(NOW)
    const saved = await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)
    expect(saved.ok && saved.plan.changedAt).toBe(NOW)
    expect((await app.readPlan())!.changedAt).toBe(NOW)

    setClock(LATER)
    const before = await tables()
    expect((await app.savePlan(renamed(starterPlan(), 'Purse'), 1)).ok).toBe(false)
    expect((await app.replacePlan(incoming(), { reason: 'restore', expected })).ok).toBe(false)
    expect(await tables()).toEqual(before)

    const replaced = await app.replacePlan(incoming(), {
      reason: 'restore',
      expected: { ...expected, revision: 2 },
    })
    expect(replaced.ok && replaced.plan.changedAt).toBe(LATER)
  })

  test('the database this app makes is the current one', async () => {
    const app = await tab()
    await app.createPlan(starterPlan())

    expect(await nativeVersion()).toBe(CURRENT_DATABASE)
  })
})
