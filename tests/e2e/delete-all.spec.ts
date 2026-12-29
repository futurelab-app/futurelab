import type { BrowserContext, Page } from '@playwright/test'
import { createStarterPlan } from '../../src/domain/plan'
import { otherTab, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'

declare global {
  interface Window {
    deleteFault?: 'refuse' | 'hold'
    releaseDelete?: () => void
    heldDatabase?: IDBDatabase
  }
}

const UNREADABLE = "Your saved plan couldn't be opened"
const UNREADABLE_BODY = 'Your data is still on this device and was not changed. Try again, or update the app.'
const TITLE = 'Delete all FutureLab data?'
const BODY =
  "This removes your plan and settings from this browser. There is no backup yet, so it can't be undone. Other sites are not affected."
const WAITING = 'Close other FutureLab tabs to finish deleting.'
const FAILED = "Your data couldn't be deleted. Try again."
const DELETED_ELSEWHERE = 'Your data was deleted in another tab'
const DAMAGED = { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' }
const OWN_KEY = 'futurelab.theme'
const OTHER_KEYS = ['futurelab-notes', 'futurelabs.x', 'other-site']

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const deleteButton = (page: Page) => button(page, 'Delete all FutureLab data')
const dialog = (page: Page) => page.getByRole('alertdialog', { name: TITLE })

/** Saves a plan that cannot be opened, next to FutureLab's own key and data that only looks like it. */
async function damage(page: Page) {
  await writePlan(page, DAMAGED, 10)
  await page.evaluate(
    async (keys) => {
      for (const key of keys) localStorage.setItem(key, 'kept')
      for (const name of ['futurelabs', 'other-site']) {
        await new Promise<void>((resolve) => {
          const request = indexedDB.open(name)
          request.onsuccess = () => {
            request.result.close()
            resolve()
          }
        })
      }
    },
    [OWN_KEY, ...OTHER_KEYS],
  )
}

const storedKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).sort())
const databaseNames = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((database) => database.name).sort())

/** Lets a test refuse or delay the browser's database deletion in this tab. */
async function controlDeletion(page: Page) {
  await page.addInitScript(() => {
    const remove = IDBFactory.prototype.deleteDatabase
    IDBFactory.prototype.deleteDatabase = function (name) {
      const fault = window.deleteFault
      if (!fault) return remove.call(this, name)
      const request = {} as IDBOpenDBRequest
      if (fault === 'refuse') {
        setTimeout(() => request.onerror?.call(request, new Event('error')))
      } else {
        window.releaseDelete = () => {
          remove.call(this, name).onsuccess = () => request.onsuccess?.call(request, new Event('success'))
        }
      }
      return request
    }
  })
}

/** A tab whose open connection holds up any deletion until the tab is closed. */
async function holdingTab(context: BrowserContext) {
  const holder = await otherTab(context)
  await holder.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('futurelab')
        request.onsuccess = () => {
          // Kept, because WebKit can collect an unused connection and close it.
          window.heldDatabase = request.result
          resolve()
        }
      }),
  )
  return holder
}

async function openUnreadable(page: Page) {
  await page.goto('./')
  await expect(heading(page, UNREADABLE)).toBeVisible()
}

async function confirmDeletion(page: Page) {
  await deleteButton(page).click()
  await dialog(page).getByRole('button', { name: 'Delete all data' }).click()
}

test.beforeEach(async ({ context }) => {
  const other = await otherTab(context)
  await damage(other)
  await other.close()
})

test('deletes an unreadable plan by keyboard alone, and only FutureLab data', async ({ browserName, page }) => {
  // WebKit keeps buttons out of the plain Tab order on a Mac.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await openUnreadable(page)
  await page.evaluate(() => sessionStorage.setItem('futurelab.loadErrorReload', 'build'))
  const before = await storedRecords(page)

  await page.keyboard.press(tab)
  await page.keyboard.press(tab)
  await expect(deleteButton(page)).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(dialog(page)).toBeVisible()
  await expect(sentence(page, BODY)).toBeVisible()
  const keep = button(page, 'Keep my data')
  await expect(keep).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(deleteButton(page)).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(keep).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(deleteButton(page)).toBeFocused()

  expect(await storedRecords(page)).toBe(before)
  expect(await storedKeys(page)).toEqual([...OTHER_KEYS, OWN_KEY].sort())

  await page.keyboard.press('Enter')
  await expect(keep).toBeFocused()
  await page.keyboard.press(tab)
  await expect(button(page, 'Delete all data')).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByLabel('Birth month')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await page.keyboard.press(tab)
  await expect(page.getByLabel('Birth month')).toBeFocused()

  expect(await storedRecords(page)).toBe('[]')
  expect(await storedKeys(page)).toEqual(OTHER_KEYS)
  expect(await databaseNames(page)).toEqual(['futurelab', 'futurelabs', 'other-site'])
  expect(await page.evaluate(() => sessionStorage.getItem('futurelab.loadErrorReload'))).toBe('build')

  await page.reload()
  await expect(page.getByLabel('Birth month')).toBeVisible()
})

test('cancels by button, changing nothing', async ({ page }) => {
  await openUnreadable(page)
  const before = await storedRecords(page)

  await deleteButton(page).click()
  await button(page, 'Keep my data').click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(heading(page, UNREADABLE)).toBeVisible()
  expect(await storedRecords(page)).toBe(before)
  expect(await storedKeys(page)).toEqual([...OTHER_KEYS, OWN_KEY].sort())
})

test('is busy while deleting, and cannot be cancelled then', async ({ page }) => {
  await controlDeletion(page)
  await openUnreadable(page)
  await page.evaluate(() => (window.deleteFault = 'hold'))

  await confirmDeletion(page)

  const busy = dialog(page).getByRole('button', { name: 'Deleting…' })
  await expect(busy).toBeDisabled()
  await expect(button(page, 'Keep my data')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(busy).toBeVisible()
  await expect(sentence(page, UNREADABLE_BODY)).toHaveCount(0)

  await page.evaluate(() => window.releaseDelete!())
  await expect(page.getByLabel('Birth month')).toBeVisible()
})

test('says where it began that deleting failed, and works on another try', async ({ page }) => {
  await controlDeletion(page)
  await openUnreadable(page)
  const before = await storedRecords(page)
  await page.evaluate(() => (window.deleteFault = 'refuse'))

  await confirmDeletion(page)

  await expect(page.getByRole('alert')).toHaveText(FAILED)
  await expect(dialog(page)).toHaveCount(0)
  await expect(deleteButton(page)).toBeFocused()
  await expect(sentence(page, UNREADABLE_BODY)).toBeVisible()
  await expect(button(page, 'Try again')).toBeVisible()
  expect(await storedRecords(page)).toBe(before)
  expect(await storedKeys(page)).toEqual([...OTHER_KEYS, OWN_KEY].sort())

  await page.evaluate(() => (window.deleteFault = undefined))
  await confirmDeletion(page)
  await expect(page.getByLabel('Birth month')).toBeVisible()
})

test('waits for a tab that holds the data, claiming nothing until it is done', async ({ context, page }) => {
  await openUnreadable(page)
  const second = await context.newPage()
  await openUnreadable(second)
  const holder = await holdingTab(context)

  await confirmDeletion(page)

  await expect(page.getByRole('status')).toHaveText(WAITING)
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Deleting…')).toBeDisabled()
  await expect(button(page, 'Deleting…')).toBeFocused()
  await expect(button(page, 'Try again')).toHaveCount(0)
  await expect(page.getByText(/was deleted|not changed|nothing was|still on this device/i)).toHaveCount(0)
  await expect(second.locator('main [aria-busy="true"]')).toBeVisible()
  await expect(second.getByText(/was deleted|not changed|nothing was|still on this device/i)).toHaveCount(0)
  expect(await storedKeys(page)).toContain(OWN_KEY)

  await holder.close()

  await expect(page.getByLabel('Birth month')).toBeVisible()
  await expect(heading(second, DELETED_ELSEWHERE)).toBeVisible()
  expect(await storedKeys(page)).toEqual(OTHER_KEYS)
})

test('ends cleanly in two tabs that delete at once', async ({ context, page }) => {
  const second = await context.newPage()
  for (const tab of [page, second]) {
    await controlDeletion(tab)
    await openUnreadable(tab)
    await tab.evaluate(() => (window.deleteFault = 'hold'))
  }

  await confirmDeletion(page)
  await confirmDeletion(second)
  // Both requests are made while the data is still there, so the browser runs one right after the other.
  const holder = await holdingTab(context)
  await page.evaluate(() => window.releaseDelete!())
  await second.evaluate(() => window.releaseDelete!())
  await holder.close()

  await expect(page.getByLabel('Birth month')).toBeVisible()
  await expect(second.getByLabel('Birth month')).toBeVisible()
})

test('wraps a long title, with the safe choice first on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await openUnreadable(page)
  await deleteButton(page).click()
  const box = page.getByRole('alertdialog')

  await box
    .getByRole('heading')
    .evaluate((title) => (title.textContent = `Delete ${'Averylongaccountname'.repeat(8)}?`))

  expect(await box.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
  const { x, width, y, height } = (await box.boundingBox())!
  expect(x).toBeGreaterThanOrEqual(0)
  expect(x + width).toBeLessThanOrEqual(320)
  expect(y).toBeGreaterThanOrEqual(0)
  expect(y + height).toBeLessThanOrEqual(480)
  const keep = (await button(page, 'Keep my data').boundingBox())!
  const remove = (await button(page, 'Delete all data').boundingBox())!
  expect(keep.y).toBeLessThan(remove.y)
})

test('tells a page brought back by the browser that its data was deleted', async ({ context, page }) => {
  const other = await otherTab(context)
  const plan = createStarterPlan(
    {
      birthMonth: '1960-01',
      retirementAge: 67,
      cashCents: 2_400_000,
      investmentCents: 0,
      yearlyIncomeCents: 0,
      yearlySpendingCents: 1_200_000,
    },
    '2027-01',
    () => crypto.randomUUID(),
  )
  // Replaces the damaged plan with a good one.
  await other.evaluate(
    () =>
      new Promise<void>((resolve) => {
        indexedDB.deleteDatabase('futurelab').onsuccess = () => resolve()
      }),
  )
  await writePlan(other, plan, 10)
  await page.goto('./')
  await expect(page.getByText('Money runs short', { exact: false })).toBeVisible()

  // A page kept for going back has its database closed, so it is told of nothing.
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await other.evaluate(
    () =>
      new Promise<void>((resolve) => {
        indexedDB.deleteDatabase('futurelab').onsuccess = () => resolve()
      }),
  )
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))

  await expect(heading(page, DELETED_ELSEWHERE)).toBeVisible()
  await expect(page.getByLabel('Birth month')).toHaveCount(0)
})
