import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { KeyStore } from '@/data/deleteAll'
import { starter } from './plans'

const plan = starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })

const open: { close(): void }[] = []

/** A fresh copy of the data modules, which is what a newly loaded tab has. */
async function tab() {
  vi.resetModules()
  const { db } = await import('@/data/db')
  const repository = await import('@/data/planRepository')
  const storage = await import('@/data/storageState')
  const { deleteAllData } = await import('@/data/deleteAll')
  open.push(db)
  return { db, deleteAllData, ...repository, ...storage }
}

/** A tab that has opened storage, saved a plan and shown it. */
async function tabWithPlan() {
  const app = await tab()
  await app.openStorage()
  await app.createPlan(plan)
  await app.readPlanForScreen()
  return app
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** A connection made without the app, which stays open until it is told to close. */
async function hold(name = 'futurelab', version?: number): Promise<IDBDatabase> {
  const database = await done(indexedDB.open(name, version))
  open.push(database)
  return database
}

const databaseNames = async () => (await indexedDB.databases()).map((database) => database.name).sort()

function keyStore(...names: string[]): KeyStore & { names(): string[] } {
  const entries = new Set(names)
  return {
    get length() {
      return entries.size
    },
    key: (index) => [...entries][index] ?? null,
    removeItem: (name) => void entries.delete(name),
    names: () => [...entries],
  }
}

/** Long enough for every queued database event to run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

afterEach(async () => {
  vi.restoreAllMocks()
  open.splice(0).forEach((connection) => connection.close())
  for (const name of await databaseNames()) await done(indexedDB.deleteDatabase(name!))
})

describe('delete all', () => {
  test('removes the database and the keys that start with futurelab.', async () => {
    const app = await tabWithPlan()
    // A version this app never writes, so that finding it gone proves removal and not only emptying.
    app.db.close()
    ;(await hold('futurelab', 20)).close()
    const keys = keyStore('futurelab.theme', 'futurelab.other', 'futurelab.third')

    expect(await app.deleteAllData(() => {}, keys)).toEqual({ ok: true })

    expect(keys.names()).toEqual([])
    expect((await indexedDB.databases()).find((database) => database.name === 'futurelab')?.version).toBe(10)
    expect(await app.readPlan()).toBeNull()
  })

  test('leaves look-alike databases and keys alone', async () => {
    const app = await tabWithPlan()
    ;(await hold('futurelabs')).close()
    ;(await hold('other-site')).close()
    const keys = keyStore('futurelabs.x', 'futurelab.theme', 'futurelab-notes', 'futurelab', 'other.futurelab.x')

    expect(await app.deleteAllData(() => {}, keys)).toEqual({ ok: true })

    expect(keys.names()).toEqual(['futurelabs.x', 'futurelab-notes', 'futurelab', 'other.futurelab.x'])
    expect(await databaseNames()).toEqual(['futurelab', 'futurelabs', 'other-site'])
  })

  test('succeeds when nothing is stored', async () => {
    const app = await tab()

    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
  })

  test('two calls at once share one deletion', async () => {
    const app = await tabWithPlan()
    const deletions = vi.spyOn(indexedDB, 'deleteDatabase')
    const keys = keyStore('futurelab.theme')

    const results = await Promise.all([app.deleteAllData(() => {}, keys), app.deleteAllData(() => {}, keys)])

    expect(results).toEqual([{ ok: true }, { ok: true }])
    expect(deletions).toHaveBeenCalledTimes(1)
  })

  test('deleting again afterwards does no harm', async () => {
    const app = await tabWithPlan()

    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })
    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })
    expect(await app.readPlanForScreen()).toBeNull()
  })

  test('a failed deletion removes no key and keeps the plan', async () => {
    const app = await tabWithPlan()
    const keys = keyStore('futurelab.theme')
    vi.spyOn(indexedDB, 'deleteDatabase').mockImplementationOnce(() => {
      const request = {} as IDBOpenDBRequest
      queueMicrotask(() => request.onerror?.(new Event('error')))
      return request
    })

    expect(await app.deleteAllData(() => {}, keys)).toEqual({ ok: false })

    expect(keys.names()).toEqual(['futurelab.theme'])
    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
    expect(await app.readPlanForScreen()).toEqual(plan)
  })

  test('waits for another connection, deleting the plan before the settings', async () => {
    const app = await tabWithPlan()
    const other = await hold()
    const keys = keyStore('futurelab.theme')
    const waiting = vi.fn()
    let finished = false

    const first = app.deleteAllData(waiting, keys).finally(() => (finished = true))
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    // A second request while waiting is told the same thing.
    const late = vi.fn()
    const second = app.deleteAllData(late, keys)
    await settle()

    expect(late).toHaveBeenCalledTimes(1)
    expect(finished).toBe(false)
    expect(keys.names()).toEqual(['futurelab.theme'])

    other.close()

    expect(await first).toEqual({ ok: true })
    expect(await second).toEqual({ ok: true })
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(keys.names()).toEqual([])
  })

  test('this tab does not report its own deletion as one made elsewhere', async () => {
    const app = await tabWithPlan()
    const other = await hold()
    const seen: string[] = []
    app.subscribeStorageState(() => seen.push(app.getStorageState().status))
    const waiting = vi.fn()

    const deletion = app.deleteAllData(waiting, keyStore())
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    // A screen that reads while the deletion waits keeps what it has.
    expect(await app.readPlanForScreen()).toEqual(plan)
    expect(seen).toEqual([])
    other.close()
    await deletion

    expect(seen).toEqual(['opening', 'ready'])
    expect(await app.readPlanForScreen()).toBeNull()
  })

  test('a deletion asked for during a retry waits for it', async () => {
    const app = await tabWithPlan()
    const seen: string[] = []
    app.subscribeStorageState(() => seen.push(app.getStorageState().status))

    const retry = app.retryStorage()
    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })
    await retry

    expect(seen).toEqual(['ready', 'opening', 'ready'])
    expect(await app.readPlanForScreen()).toBeNull()
  })

  test('a read cut off by the deletion reports nothing', async () => {
    const app = await tabWithPlan()
    const seen: string[] = []
    app.subscribeStorageState(() => seen.push(app.getStorageState().status))

    const read = app.readPlanForScreen()
    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })
    await read

    expect(seen).toEqual(['opening', 'ready'])
  })

  test('nothing of the old plan is kept when storage cannot be reopened', async () => {
    const app = await tabWithPlan()
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('Refused.', 'SecurityError')
    })

    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })

    expect(app.getStorageState().status).toBe('unavailable')
    expect(app.hasPlanOnScreen()).toBe(false)
  })

  test('a failed deletion leaves an upgraded tab closed', async () => {
    const app = await tabWithPlan()
    ;(await hold('futurelab', 20)).close()
    const opens = vi.spyOn(indexedDB, 'open')
    vi.spyOn(indexedDB, 'deleteDatabase').mockImplementationOnce(() => {
      throw new DOMException('Refused.', 'UnknownError')
    })

    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: false })

    expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' })
    expect(opens).not.toHaveBeenCalled()
  })

  test('a tab that another tab upgraded starts again after its own deletion', async () => {
    const app = await tabWithPlan()
    const newer = await hold('futurelab', 20)
    expect(app.getStorageState()).toEqual({ status: 'updatedElsewhere' })
    newer.close()

    expect(await app.deleteAllData(() => {}, keyStore())).toEqual({ ok: true })

    expect(app.getStorageState()).toEqual({ status: 'ready', readOnly: false })
    expect(await app.readPlanForScreen()).toBeNull()
  })
})

describe('a deletion made elsewhere', () => {
  test('is not reported while another connection still holds it up', async () => {
    const app = await tabWithPlan()
    const other = await hold()

    const deletion = done(indexedDB.deleteDatabase('futurelab'))
    await settle()

    expect(app.getStorageState()).toEqual({ status: 'opening' })
    // Reading during the wait neither blocks nor reports a fault.
    await app.readPlanForScreen()
    expect(app.getStorageState()).toEqual({ status: 'opening' })

    other.close()
    await deletion

    await vi.waitFor(() => expect(app.getStorageState()).toEqual({ status: 'deletedElsewhere' }))
    expect(await databaseNames()).toEqual([])
  })

  test('is reported to a page the browser had set aside, which heard nothing', async () => {
    const app = await tabWithPlan()
    // What Dexie does to a page kept for going back.
    app.db.close({ disableAutoOpen: false })
    await done(indexedDB.deleteDatabase('futurelab'))

    await app.readPlanForScreen()

    expect(app.getStorageState()).toEqual({ status: 'deletedElsewhere' })
  })
})
