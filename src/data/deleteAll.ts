import { closeForDeletion, db } from './db'
import { reopenAfterDeletion, storageSettled } from './storageState'

/** Enough of localStorage to remove entries one by one. */
export type KeyStore = Pick<Storage, 'length' | 'key' | 'removeItem'>

// The dot keeps names that only start alike, such as another project's "futurelab-notes" on a shared host.
// The offline files and the reload marker in sessionStorage stay, because they hold nothing the user entered.
const PREFIX = 'futurelab.'

let running: Promise<{ ok: boolean }> | undefined
let held = false
const toldToWait = new Set<() => void>()

function deleteDatabase(onBlocked: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(db.name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    // The browser keeps the request and finishes it once every other connection has closed.
    request.onblocked = onBlocked
  })
}

function removeKeys(keys: KeyStore): void {
  // Listed first, because removing an entry moves the others.
  const names = Array.from({ length: keys.length }, (_, index) => keys.key(index))
  for (const name of names) if (name?.startsWith(PREFIX)) keys.removeItem(name)
}

async function run(keys?: KeyStore): Promise<{ ok: boolean }> {
  await storageSettled()
  const finish = closeForDeletion()
  let deleted = false
  try {
    await deleteDatabase(() => {
      held = true
      toldToWait.forEach((tell) => tell())
    })
    deleted = true
    removeKeys(keys ?? window.localStorage)
    return { ok: true }
  } catch {
    return { ok: false }
  } finally {
    finish()
    await reopenAfterDeletion(deleted)
  }
}

/**
 * Deletes the database and then FutureLab's own keys. Calls made while one runs share it.
 * `onWaiting` means another tab has to close before the deletion can happen.
 */
export function deleteAllData(onWaiting: () => void, keys?: KeyStore): Promise<{ ok: boolean }> {
  toldToWait.add(onWaiting)
  if (held) onWaiting()
  running ??= run(keys).finally(() => {
    running = undefined
    held = false
    toldToWait.clear()
  })
  return running
}
