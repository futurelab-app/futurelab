import { db } from './db'

export type StoredData = { plans: unknown[]; versions: unknown[] }

const TABLES = ['plans', 'versions'] as const

function readTables(database: IDBDatabase): Promise<StoredData> {
  // An older database has no earlier versions yet.
  const present = TABLES.filter((name) => database.objectStoreNames.contains(name))
  const data: StoredData = { plans: [], versions: [] }
  if (!present.length) return Promise.resolve(data)

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(present, 'readonly')
    for (const name of present) {
      const all = transaction.objectStore(name).getAll()
      all.onsuccess = () => (data[name] = all.result)
    }
    transaction.oncomplete = () => resolve(data)
    transaction.onabort = () => reject(transaction.error)
  })
}

/**
 * Every record of both tables exactly as it is, for data this version cannot or must not understand. It is null when
 * there is no database, and asking does not make one.
 */
export function readStoredData(): Promise<StoredData | null> {
  return new Promise((resolve, reject) => {
    // Without a version, so that nothing is upgraded. Only a missing database then asks for an upgrade.
    const request = indexedDB.open(db.name)
    let missing = false
    request.onupgradeneeded = () => {
      missing = true
      request.transaction!.abort()
    }
    request.onerror = (event) => {
      event.preventDefault()
      if (missing) resolve(null)
      else reject(request.error)
    }
    request.onsuccess = () => {
      const database = request.result
      // Never in the way of a deletion or an upgrade.
      database.onversionchange = () => database.close()
      readTables(database)
        .then(resolve, reject)
        .finally(() => database.close())
    }
  })
}
