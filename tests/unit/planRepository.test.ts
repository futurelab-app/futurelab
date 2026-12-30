import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { migratePlan } from '@/domain/planMigrations'
import { simulatePlan } from '@/engines/projection/simulate'
import { starter } from './plans'
import { closeAndDeleteAll, connect, done, nativeVersion, tab } from './tabs'

const fixture = () =>
  JSON.parse(readFileSync(new URL('../fixtures/plan-format-1.json', import.meta.url), 'utf8')) as PlanDoc

const starterPlan = () => starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })

const renamed = (plan: PlanDoc, name: string): PlanDoc => ({
  ...plan,
  accounts: plan.accounts.map((account, index) => (index === 0 ? { ...account, name } : account)),
})

/** A connection made without the app, such as one held by another version of it. */
async function rawDatabase(version?: number, keyPath = 'id'): Promise<IDBDatabase> {
  const request = indexedDB.open('futurelab', version)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains('plans')) request.result.createObjectStore('plans', { keyPath })
  }
  return connect(request)
}

async function rawPut(record: unknown, version?: number) {
  const database = await rawDatabase(version)
  await done(database.transaction('plans', 'readwrite').objectStore('plans').put(record))
  database.close()
}

/** Every stored record as text, so that any change at all shows. */
async function stored(): Promise<string> {
  const database = await rawDatabase()
  const records = await done(database.transaction('plans').objectStore('plans').getAll())
  database.close()
  return JSON.stringify(records)
}

afterEach(async () => {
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

    expect(once).toEqual({ ok: true, plan: { ...change, revision: 2 } })
    expect(again).toEqual({ ok: false, reason: 'conflict', latest: { ...change, revision: 2 } })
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
    await rawPut({ ...starterPlan(), schemaVersion: 2 }, 10)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
    expect(await app.readPlan()).toEqual(starterPlan())
    expect(await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)).toEqual({ ok: false, reason: 'readOnly' })
    expect(await stored()).toBe(before)
  })

  test('a newer plan format that does not fit is unreadable and never saved', async () => {
    await rawPut({ ...starterPlan(), schemaVersion: 2, goals: [] }, 10)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState().status).toBe('unreadable')
    expect(await app.savePlan(starterPlan(), 1)).toEqual({ ok: false, reason: 'readOnly' })
    await expect(app.createPlan(starterPlan())).rejects.toThrow()
    expect(await stored()).toBe(before)
  })

  test('a database opened by newer code is read-only and left at its version', async () => {
    await rawPut(starterPlan(), 20)
    const before = await stored()
    const app = await tab()

    await app.openStorage()

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
    expect(await app.readPlan()).toEqual(starterPlan())
    expect(await app.savePlan(renamed(starterPlan(), 'Wallet'), 1)).toEqual({ ok: false, reason: 'readOnly' })
    await expect(app.createPlan({ ...starterPlan(), id: 'other' })).rejects.toThrow()
    expect(await stored()).toBe(before)
    expect(await nativeVersion()).toBe(20)
  })

  test('a newer database without a plan this version can find is not taken for an empty one', async () => {
    ;(await rawDatabase(20)).close()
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

    await rawPut({ ...starterPlan(), schemaVersion: 2 })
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
    ;(await rawDatabase(20)).close()

    await expect(app.readPlanForScreen()).resolves.toEqual(starterPlan())
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: true })
  })

  test('is not taken for an empty app when the plan has moved', async () => {
    const app = await putAway()
    const newer = await rawDatabase(20)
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

    await expect(app.readPlanForScreen()).resolves.toEqual(starterPlan())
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

    await expect(app.readPlanForScreen()).resolves.toEqual(starterPlan())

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

    ;(await rawDatabase(20)).close()

    expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' })
    await expect(app.readPlanForScreen()).resolves.toEqual(starterPlan())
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
  test('loads unchanged and projects to its end', () => {
    const result = migratePlan(fixture())
    expect(result).toEqual({ status: 'current', plan: fixture() })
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
