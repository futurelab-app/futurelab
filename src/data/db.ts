import Dexie, { type Table } from 'dexie'
import type { PlanDoc } from '@/domain/plan'
import type { PlanVersion } from '@/domain/planVersion'

const DATABASE_VERSION = 2

// Later formats add versions here. Never edit a released one, and never drop a table or index:
// on a database from a newer version, Dexie would add it back, which writes to newer data.
export const db = new Dexie('futurelab') as Dexie & {
  plans: Table<PlanDoc, string>
  /** Plans as they were before something replaced them, numbered in the order they were stored. */
  versions: Table<PlanVersion & { seq: number }, number, PlanVersion>
}
db.version(1).stores({ plans: 'id' })
db.version(DATABASE_VERSION).stores({ versions: '++seq' })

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
