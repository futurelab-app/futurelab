import type { PlanVersion } from '@/domain/planVersion'
import { connect, done } from './tabs'

/** The browser's own version number of the database this app opens. */
export const CURRENT_DATABASE = 20

/**
 * A connection made without the app, such as one held by another version of it. A new database gets the tables that the
 * app's version of that number has, and a newer one keeps every table, as newer versions never drop one.
 */
export async function rawDatabase(version?: number, keyPath = 'id'): Promise<IDBDatabase> {
  const request = indexedDB.open('futurelab', version)
  request.onupgradeneeded = () => {
    const names = request.result.objectStoreNames
    if (!names.contains('plans')) request.result.createObjectStore('plans', { keyPath })
    if ((version ?? 0) >= CURRENT_DATABASE && !names.contains('versions')) {
      request.result.createObjectStore('versions', { keyPath: 'seq', autoIncrement: true })
    }
  }
  return connect(request)
}

export async function rawPut(record: unknown, version?: number) {
  const database = await rawDatabase(version)
  await done(database.transaction('plans', 'readwrite').objectStore('plans').put(record))
  database.close()
}

export async function rawVersions(versions: (PlanVersion | object)[]) {
  const database = await rawDatabase()
  const store = database.transaction('versions', 'readwrite').objectStore('versions')
  await Promise.all(versions.map((version) => done(store.add(version))))
  database.close()
}

/** The complete contents of both tables. */
export async function tables(): Promise<{ plans: unknown[]; versions: unknown[] }> {
  const database = await rawDatabase()
  const transaction = database.transaction(['plans', 'versions'])
  const [plans, versions] = await Promise.all([
    done(transaction.objectStore('plans').getAll()),
    done(transaction.objectStore('versions').getAll()),
  ])
  database.close()
  return { plans, versions }
}
