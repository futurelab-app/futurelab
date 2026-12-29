import 'fake-indexeddb/auto'
import { vi } from 'vitest'

const open: { close(): void }[] = []

/** A fresh copy of the data modules, which is what a newly loaded tab has. */
export async function tab() {
  vi.resetModules()
  const { db } = await import('@/data/db')
  const repository = await import('@/data/planRepository')
  const storage = await import('@/data/storageState')
  const { deleteAllData } = await import('@/data/deleteAll')
  open.push(db)
  return { db, deleteAllData, ...repository, ...storage }
}

export const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Opens a database without the app. It stays open until it is told to close, or the test ends. */
export async function connect(request: IDBOpenDBRequest): Promise<IDBDatabase> {
  const database = await done(request)
  open.push(database)
  return database
}

export const databaseNames = async () => (await indexedDB.databases()).map((database) => database.name).sort()

/** The browser's own version number of FutureLab's database. */
export const nativeVersion = async () =>
  (await indexedDB.databases()).find((database) => database.name === 'futurelab')?.version

export async function closeAndDeleteAll() {
  open.splice(0).forEach((connection) => connection.close())
  for (const name of await databaseNames()) await done(indexedDB.deleteDatabase(name!))
}
