import type { BrowserContext, Page } from '@playwright/test'

/** A page on the app's own host that does not run the app, standing in for another tab. */
export async function otherTab(context: BrowserContext) {
  await context.route('**/other-tab', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Other tab</title>' }),
  )
  const page = await context.newPage()
  await page.goto('./other-tab')
  return page
}

export async function writePlan(page: Page, record: object, version: number) {
  await page.evaluate(
    ([stored, nativeVersion]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab', nativeVersion)
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('plans')) {
            request.result.createObjectStore('plans', { keyPath: 'id' })
          }
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const transaction = request.result.transaction('plans', 'readwrite')
          transaction.objectStore('plans').put(stored)
          transaction.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
    [record, version] as const,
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
