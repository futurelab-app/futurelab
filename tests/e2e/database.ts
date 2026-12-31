import { expect, type BrowserContext, type Page } from '@playwright/test'

/** The version of the database the app opens. */
export const CURRENT_DATABASE = 20
/** Far above it, so that it stays newer. */
export const NEWER_DATABASE = 30
/** A plan format the app does not know. */
export const NEWER_FORMAT = 3

/** A page on the app's own host that does not run the app, standing in for another tab. */
export async function otherTab(context: BrowserContext) {
  await context.route('**/other-tab', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Other tab</title>' }),
  )
  const page = await context.newPage()
  await page.goto('./other-tab')
  return page
}

/**
 * Writes records straight into a table. A database made here gets the tables that the app's version of that number has,
 * and a newer one keeps every table, as newer versions never drop one.
 */
async function write(page: Page, table: 'plans' | 'versions', records: object[], version?: number) {
  await page.evaluate(
    ([table, records, version, current]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab', version)
        request.onupgradeneeded = () => {
          const names = request.result.objectStoreNames
          if (!names.contains('plans')) request.result.createObjectStore('plans', { keyPath: 'id' })
          if (request.result.version >= current && !names.contains('versions')) {
            request.result.createObjectStore('versions', { keyPath: 'seq', autoIncrement: true })
          }
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const transaction = request.result.transaction(table, 'readwrite')
          for (const record of records) transaction.objectStore(table).put(record)
          transaction.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
    [table, records, version, CURRENT_DATABASE] as const,
  )
}

/**
 * Stores a plan as an earlier visit left it. It also stores the answer to the explanation of where the data lives, so
 * that tests about other things do not meet that dialog, unless `explained` is false.
 */
export async function writePlan(page: Page, record: object, version: number, { explained = true } = {}) {
  await write(page, 'plans', [record], version)
  if (!explained) return
  await page.evaluate(() => {
    try {
      localStorage.setItem('futurelab.dataExplained', 'yes')
    } catch {
      // A test that refuses storage then meets the app as that browser would.
    }
  })
}

/** Adds earlier versions to a database the app has already made. */
export const writeVersions = (page: Page, versions: object[]) => write(page, 'versions', versions)

/** Every earlier version, in the order they were stored. */
export function storedVersions(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open('futurelab')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const all = request.result.transaction('versions').objectStore('versions').getAll()
          all.onsuccess = () => {
            request.result.close()
            resolve(all.result)
          }
        }
      }),
  )
}

/** Every stored record as text, so that any change at all shows. */
export function storedRecords(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('futurelab')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const all = request.result.transaction('plans').objectStore('plans').getAll()
          all.onsuccess = () => {
            request.result.close()
            resolve(JSON.stringify(all.result))
          }
        }
      }),
  )
}

export async function deleteDatabase(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        indexedDB.deleteDatabase('futurelab').onsuccess = () => resolve()
      }),
  )
}

/** Opens the database and keeps it open until the page closes, as a tab of another app version would. */
export function holdDatabase(page: Page, version: number): Promise<void> {
  return page.evaluate(
    (wanted) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab', wanted)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          // Kept, because WebKit can collect an unused connection and close it.
          Object.assign(window, { heldDatabase: request.result })
          resolve()
        }
      }),
    version,
  )
}

/** How many tabs have unsaved changes. */
export const tabsWithDrafts = (page: Page) =>
  page.evaluate(
    async () => (await navigator.locks.query()).held!.filter(({ name }) => name === 'futurelab-draft').length,
  )

/** Closes a tab that has unsaved changes, and waits until the tab that stays can see that they are gone. */
export async function closeWithDraft(tab: Page, stays: Page) {
  const before = await tabsWithDrafts(stays)
  await tab.close()
  await expect.poll(() => tabsWithDrafts(stays)).toBe(before - 1)
}
