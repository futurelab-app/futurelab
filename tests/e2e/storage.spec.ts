import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  CURRENT_DATABASE,
  holdDatabase,
  NEWER_DATABASE,
  NEWER_FORMAT,
  otherTab,
  storedRecords,
  storedVersions,
  writePlan,
  writeVersions,
} from './database'
import { expect, test } from './fixtures'
import { answer, ANSWERS, createPlan, RESULT, savedPlan } from './starter'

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
  await writePlan(other, { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' }, CURRENT_DATABASE)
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

test('saves a copy of data that cannot be opened, and leaves it where it was', async ({ context, page }) => {
  // Downloads on every device, the touch screen included.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => false })
  })
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  const damaged = { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' }
  const version = { savedAt: '2026-12-01T00:00:00.000Z', reason: 'restart', plan: 'damaged too' }
  const other = await otherTab(context)
  await writePlan(other, damaged, CURRENT_DATABASE)
  await writeVersions(other, [version])
  const before = await storedRecords(other)
  await other.close()

  await page.goto('./')
  await expect(heading(page, UNREADABLE)).toBeVisible()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save a copy of the stored data' }).click(),
  ])

  const name = 'futurelab-stored-data-2027-01-15.json'
  expect(file.suggestedFilename()).toBe(name)
  const copy = JSON.parse(readFileSync(await file.path(), 'utf8'))
  expect(copy.plans).toEqual([damaged])
  expect(copy.versions).toEqual([version])
  // The other status here is the one that speaks of deleting.
  await expect(page.getByRole('status').filter({ hasText: 'Backup' })).toHaveText(
    `Backup file made: ${name}. Check that it is where you keep your files.`,
  )
  expect(await storedRecords(page)).toBe(before)
  expect(await storedVersions(page)).toEqual([{ ...version, seq: 1 }])
  // A copy of unreadable data is not a backup of the plan.
  expect(await page.evaluate(() => localStorage.getItem('futurelab.lastBackup'))).toBeNull()
})

test('asks to close an older tab, then continues by itself', async ({ context, page }) => {
  const older = await otherTab(context)
  await holdDatabase(older, 5)

  await page.goto('./')

  await expect(heading(page, 'Close other FutureLab tabs')).toBeVisible()
  await expect(sentence(page, 'Another tab is holding the old version open. Close it to continue.')).toBeVisible()
  await expect(page.getByRole('button')).toHaveText(['Settings'])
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

/** The version of the database that the released app made. */
const RELEASED_DATABASE = 10

type StoredPlan = { schemaVersion: number; assumptions: { inflation: { value: number } } }

test('upgrades the database and plan of the released version in place', async ({ context, page }) => {
  const released = JSON.parse(readFileSync(new URL('../fixtures/plan-format-1.json', import.meta.url), 'utf8'))
  const other = await otherTab(context)
  await writePlan(other, released, RELEASED_DATABASE)
  await other.close()
  const stored = async () => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!
  const inflation = page.getByLabel('Inflation per year', { exact: true })
  const showPlan = async () => {
    if (page.viewportSize()!.width < 1024) await page.getByRole('tab', { name: 'Plan', exact: true }).click()
  }

  await page.goto('./')
  await showPlan()
  await expect(inflation).toHaveValue('3')
  expect(await stored()).toEqual(released)
  expect(await storedVersions(page)).toEqual([])
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).find((item) => item.name === 'futurelab')?.version),
  ).toBe(CURRENT_DATABASE)

  await inflation.fill('4')
  await inflation.press('Enter')
  await expect.poll(async () => (await stored()).assumptions.inflation.value).toBe(0.04)

  const reloaded = page.waitForEvent('load')
  await page.reload()
  await reloaded
  await showPlan()
  await expect(inflation).toHaveValue('4')
  expect((await stored()).schemaVersion).toBe(2)
})

const newerVersions = [
  { title: 'a database from a newer version', record: savedPlan(), version: NEWER_DATABASE },
  {
    title: 'a plan format from a newer version',
    record: { ...savedPlan(), schemaVersion: NEWER_FORMAT },
    version: CURRENT_DATABASE,
  },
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
    await expect(page.getByLabel('Birth month')).toBeDisabled()
    // Nothing on the page changes the plan: besides "Reload", a button that is not disabled only moves around it or
    // changes what is shown.
    const narrow = page.viewportSize()!.width < 1024
    const changesView = /^(Today's dollars|Future dollars|How this is calculated|Details$|\d{4})/
    await expect(page.getByRole('button', { disabled: false }).filter({ hasNotText: changesView })).toHaveText([
      'Skip to results',
      'Settings',
      ...(narrow ? [/^Short from/] : []),
      'Reload',
    ])

    // The page looks the same before and after, so only the load event shows that it was replaced.
    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'Reload' }).click()
    await reloaded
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

test('keeps the page after another tab upgrades the database, and stays closed', async ({ context, page }) => {
  const other = await otherTab(context)
  await writePlan(other, savedPlan(), CURRENT_DATABASE)
  await countOpens(page)
  await page.goto('./')
  await expect(sentence(page, RESULT)).toBeVisible()
  const opens = await page.evaluate(() => window.databaseOpens)

  await holdDatabase(other, NEWER_DATABASE)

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

  await holdDatabase(await otherTab(context), NEWER_DATABASE)

  await expect(heading(page, UPDATED)).toBeVisible()
  await expect(sentence(page, 'Reload to continue.')).toBeVisible()
  await expectNoPlanPage(page)
})

/** Every answer is still there to copy, and none can be typed over or sent. */
async function expectLockedAnswers(page: Page) {
  await expect(page.getByLabel('Birth month')).toHaveValue('1')
  for (const [label, text] of [
    ['Birth year', ANSWERS.birthYear],
    ['Retirement age', ANSWERS.retirementAge],
    ['Cash balance', ANSWERS.cash],
    ['Yearly spending', ANSWERS.spending],
  ] as const) {
    await expect(page.getByLabel(label)).toHaveValue(text)
    await expect(page.getByLabel(label)).not.toBeEditable()
  }
  await expect(page.getByRole('button', { name: 'Show my projection' })).toBeDisabled()
}

test('keeps a filled first form to copy from after another tab upgrades the database', async ({ context, page }) => {
  await page.goto('./')
  await answer(page, ANSWERS)

  await holdDatabase(await otherTab(context), NEWER_DATABASE)

  await expect(page.getByRole('alert').getByText(UPDATED, { exact: true })).toBeVisible()
  await expect(
    sentence(page, "Changes not saved in this tab can't be saved. Copy what you need, then reload."),
  ).toBeVisible()
  await expectLockedAnswers(page)
})

test('keeps a filled first form to copy from after another tab creates a plan', async ({ context, page }) => {
  await context.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await answer(page, { ...ANSWERS, investments: '777' })
  const other = await context.newPage()
  await other.goto('./')
  await createPlan(other)

  await expect(page.getByRole('alert').getByText('A plan was created in another tab', { exact: true })).toBeVisible()
  await expectLockedAnswers(page)
  await expect(page.getByLabel('Investment balance')).toHaveValue('777')

  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(sentence(page, RESULT)).toBeVisible()
})

test('shows the plan another tab creates when nothing was typed here', async ({ context, page }) => {
  await context.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByLabel('Birth month')).toBeVisible()
  const other = await context.newPage()
  await other.goto('./')
  await createPlan(other)

  await expect(sentence(page, RESULT)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show my projection' })).toHaveCount(0)
})
