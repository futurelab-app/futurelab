import Dexie, { type Table } from 'dexie'
import type { PlanDoc } from '@/domain/plan'

export const DATABASE_VERSION = 1

// Later formats add versions here. Never edit a released one, and never drop a table or index:
// on a database from a newer version, Dexie would add it back, which writes to newer data.
export const db = new Dexie('futurelab') as Dexie & { plans: Table<PlanDoc, string> }
db.version(DATABASE_VERSION).stores({ plans: 'id' })

/** Whether newer code has opened the database. The browser's version number is ten times Dexie's. */
export const isNewerDatabase = () => Math.floor(db.backendDB().version / 10) > DATABASE_VERSION

export function watchDatabase(events: { upgraded(): void; deleted(): void; blocked(): void }): void {
  db.on('versionchange', (event) => {
    db.close()
    if (event.newVersion === null) events.deleted()
    else events.upgraded()
    // Stops Dexie's own handler, which would let the next query open the database again.
    return false
  })
  db.on('blocked', () => events.blocked())
}

let deletingHere = false

/** Whether this tab is deleting the database itself. */
export const isDeletingHere = () => deletingHere

/** Closes the connection for a deletion that this tab starts. Call the result once the attempt is over. */
export function closeForDeletion(): () => void {
  deletingHere = true
  db.close()
  return () => void (deletingHere = false)
}

/** Settles once a deletion asked for elsewhere has run, however long another tab holds it up. */
export function afterPendingDeletion(): Promise<void> {
  return new Promise((resolve) => {
    // The browser answers this only after the deletion that is ahead of it.
    const request = indexedDB.open(db.name)
    // Nothing is left to open, and asking must not make a new database.
    request.onupgradeneeded = () => request.transaction!.abort()
    request.onerror = (event) => {
      event.preventDefault()
      resolve()
    }
    request.onsuccess = () => {
      request.result.close()
      resolve()
    }
  })
}
