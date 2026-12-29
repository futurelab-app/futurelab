import type { Page } from '@playwright/test'
import { createStarterPlan } from '../../src/domain/plan'
import { otherTab, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'

declare global {
  interface Window {
    storageFault?: 'refuse' | 'hold'
    failOpen(): void
    databaseOpens: number
  }
}

const UNAVAILABLE = "FutureLab can't open storage"
const UNAVAILABLE_BODY =
  'This can happen in private windows or when site storage is blocked. Use a normal window or allow storage, then try again. Nothing was erased.'
const UNREADABLE = "Your saved plan couldn't be opened"
const UNREADABLE_BODY = 'Your data is still on this device and was not changed. Try again, or update the app.'

const NEWER = 'This plan was saved by a newer version'
const NEWER_BODY = 'You can look, but not change anything, until you update.'
const UPDATED = 'FutureLab was updated in another tab'
// Born January 1960, retiring at 67, with $24,000 in cash and $12,000 of yearly spending.
const RESULT = 'Money runs short in December 2028 (age 68), $313,000 in total.'

function savedPlan() {
  let count = 0
  return createStarterPlan(
    {
      birthMonth: '1960-01',
      retirementAge: 67,
      cashCents: 2_400_000,
      investmentCents: 0,
      yearlyIncomeCents: 0,
      yearlySpendingCents: 1_200_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

async function expectNoPlanPage(page: Page) {
  await expect(page.getByLabel('Birth month')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show my projection' })).toHaveCount(0)
  await expect(page.getByText('$')).toHaveCount(0)
}

/** Makes the browser's database open call fail or hang until the test lets it work. */
async function breakStorage(page: Page, fault: 'refuse' | 'hold') {
  await page.addInitScript((initial) => {
    const open = IDBFactory.prototype.open
    window.storageFault = initial
    IDBFactory.prototype.open = function (...args) {
      if (window.storageFault === 'refuse') throw new DOMException('Refused.', 'SecurityError')
      if (window.storageFault === 'hold') {
        const request = {} as IDBOpenDBRequest
        window.failOpen = () => {
          const error = new DOMException('Refused.', 'SecurityError')
          request.onerror?.({ target: { error }, preventDefault() {}, stopPropagation() {} } as unknown as Event)
        }
        return request
      }
      return open.apply(this, args)
    }
  }, fault)
}

test('says that storage cannot be opened, and a retry works once it can', async ({ page }) => {
  await breakStorage(page, 'refuse')
  await page.goto('./')

  await expect(heading(page, UNAVAILABLE)).toBeVisible()
  await expect(sentence(page, UNAVAILABLE_BODY)).toBeVisible()
  await expect(sentence(page, 'Not ready for real data. Use made-up numbers.')).toBeVisible()
  await expectNoPlanPage(page)

  const details = sentence(page, 'SecurityError')
  await expect(details).toBeHidden()
  await sentence(page, 'Details').click()
  await expect(details).toBeVisible()

  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await page.evaluate(() => (window.storageFault = 'hold'))
  await page.getByRole('button', { name: 'Try again' }).click()
  const trying = page.getByRole('button', { name: 'Trying…' })
  await expect(trying).toBeDisabled()
  await expect(trying).toBeFocused()
  await page.evaluate(() => window.failOpen())
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled()
  await expect(heading(page, UNAVAILABLE)).toBeVisible()

  await page.evaluate(() => (window.storageFault = undefined))
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel('Birth month')).toBeVisible()
  await expect(heading(page, UNAVAILABLE)).toHaveCount(0)
})

test('shows placeholders, not the starter form, while storage opens', async ({ page }) => {
  await breakStorage(page, 'hold')
  await page.goto('./')

  await expect(page.locator('main [aria-busy="true"]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'FutureLab' })).toBeVisible()
  await expectNoPlanPage(page)
})

test('leaves a damaged plan exactly as it was', async ({ context, page }) => {
  const other = await otherTab(context)
  await writePlan(other, { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' }, 10)
  const before = await storedRecords(other)
  await other.close()

  await page.goto('./')

  await expect(heading(page, UNREADABLE)).toBeVisible()
  await expect(sentence(page, UNREADABLE_BODY)).toBeVisible()
  await expectNoPlanPage(page)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled()
  await expect(heading(page, UNREADABLE)).toBeVisible()
  expect(await storedRecords(page)).toBe(before)
})

test('asks to close an older tab, then continues by itself', async ({ context, page }) => {
  const older = await otherTab(context)
  await older.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('futurelab', 5)
        request.onsuccess = () => resolve()
      }),
  )

  await page.goto('./')

  await expect(heading(page, 'Close other FutureLab tabs')).toBeVisible()
  await expect(sentence(page, 'Another tab is holding the old version open. Close it to continue.')).toBeVisible()
  await expect(page.getByRole('button')).toHaveCount(0)
  await expectNoPlanPage(page)

  await older.close()
  await expect(page.getByLabel('Birth month')).toBeVisible()
})

test('says that the data was deleted in another tab', async ({ context, page }) => {
  await page.goto('./')
  await expect(page.getByLabel('Birth month')).toBeVisible()

  const other = await otherTab(context)
  await other.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('futurelab')
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      }),
  )

  await expect(heading(page, 'Your data was deleted in another tab')).toBeVisible()
  await expect(sentence(page, 'Reload to start again.')).toBeVisible()
  await expectNoPlanPage(page)

  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByLabel('Birth month')).toBeVisible()
})

const newerVersions = [
  { title: 'a database from a newer version', record: savedPlan(), version: 20 },
  { title: 'a plan format from a newer version', record: { ...savedPlan(), schemaVersion: 2 }, version: 10 },
]

for (const { title, record, version } of newerVersions) {
  test(`shows ${title} without changing it`, async ({ context, page }) => {
    const other = await otherTab(context)
    await writePlan(other, record, version)
    const before = await storedRecords(other)

    await page.goto('./')

    await expect(page.getByRole('alert').getByText(NEWER, { exact: true })).toBeVisible()
    await expect(sentence(page, NEWER_BODY)).toBeVisible()
    await expect(sentence(page, RESULT)).toBeVisible()
    await expect(page.getByLabel('Birth month')).toHaveCount(0)
    await expect(page.getByRole('button')).toHaveText(['Reload'])

    await page.getByRole('button', { name: 'Reload' }).click()
    await expect(sentence(page, NEWER_BODY)).toBeVisible()
    await expect(sentence(page, RESULT)).toBeVisible()
    expect(await storedRecords(page)).toBe(before)
    expect(
      await page.evaluate(async () => (await indexedDB.databases()).find((item) => item.name === 'futurelab')?.version),
    ).toBe(version)
  })
}

/** Counts how often the app asks the browser to open the database. */
async function countOpens(page: Page) {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    window.databaseOpens = 0
    IDBFactory.prototype.open = function (...args) {
      window.databaseOpens++
      return open.apply(this, args)
    }
  })
}

/** Another tab opens a newer version of the database and keeps it open. */
async function upgradeFrom(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab', 20)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      }),
  )
}

test('keeps the page after another tab upgrades the database, and stays closed', async ({ context, page }) => {
  const other = await otherTab(context)
  await writePlan(other, savedPlan(), 10)
  await countOpens(page)
  await page.goto('./')
  await expect(sentence(page, RESULT)).toBeVisible()
  const opens = await page.evaluate(() => window.databaseOpens)

  await upgradeFrom(other)

  await expect(page.getByRole('alert').getByText(UPDATED, { exact: true })).toBeVisible()
  await expect(sentence(page, 'Reload to continue.')).toBeVisible()
  await expect(sentence(page, RESULT)).toBeVisible()

  // Makes every live query read again, as when a browser brings a page back.
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect(sentence(page, RESULT)).toBeVisible()
  await expect(sentence(page, UPDATED)).toBeVisible()
  expect(await page.evaluate(() => window.databaseOpens)).toBe(opens)

  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(sentence(page, NEWER_BODY)).toBeVisible()
  await expect(sentence(page, RESULT)).toBeVisible()
})

test('replaces a page without a plan after another tab upgrades the database', async ({ context, page }) => {
  await page.goto('./')
  await expect(page.getByLabel('Birth month')).toBeVisible()

  await upgradeFrom(await otherTab(context))

  await expect(heading(page, UPDATED)).toBeVisible()
  await expect(sentence(page, 'Reload to continue.')).toBeVisible()
  await expectNoPlanPage(page)
})
