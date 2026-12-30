import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { encodeBackup, readBackup } from '../../src/domain/backup'
import { CURRENT_DATABASE, NEWER_FORMAT, otherTab, writePlan } from './database'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'
import { noShareSheet, shareSheet } from './sharing'
import { savedPlan } from './starter'

declare global {
  interface Window {
    reminderLooked?: boolean
  }
}

const NEVER = 'Your plan has not been backed up yet.'
const since = (day: string) => `You have not saved a backup since ${day}, and your plan has changed.`
const made = (name: string) => `Backup file made: ${name}. Check that it is where you keep your files.`
const FAILED = "The backup file couldn't be made. Your data is unchanged. Try again."
const RESTORED = 'Backup restored. Your previous plan is kept under Earlier versions.'
const ANY_LINE = /saved a backup since|has not been backed up|Backup file made|backup file couldn't/

/** The day the plan is first seen, then 30 and 31 days after it. */
const FIRST = '2027-01-15'
const DAY_30 = '2027-02-14'
const DAY_31 = '2027-02-15'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const line = (page: Page) => page.getByRole('status').filter({ hasText: ANY_LINE }).locator('..')
const inLine = (page: Page, name: string) => line(page).getByRole('button', { name, exact: true })
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const stored = (page: Page, key: string) => page.evaluate((key) => localStorage.getItem(key), key)
const noDialog = (page: Page) =>
  expect(page.locator('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')).toHaveCount(0)

const setDay = (page: Page, day: string) => page.clock.setFixedTime(new Date(`${day}T12:00:00`))

async function open(page: Page, record: { schemaVersion: number } = savedPlan()) {
  // The reminder reads the note of the last backup last, so its absence means something from then on.
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key === 'futurelab.lastBackup') window.reminderLooked = true
      return get.call(this, key)
    }
  })
  const other = await otherTab(page.context())
  await writePlan(other, record, CURRENT_DATABASE)
  await other.close()
  await setDay(page, FIRST)
  await page.goto('./')
  // Waits for the first look, which starts the 30 days, before a test moves the clock. A newer plan gets no look.
  if (record.schemaVersion === NEWER_FORMAT) await expect(button(page, 'Settings')).toBeVisible()
  else await looked(page)
}

async function looked(page: Page) {
  await expect(page.getByRole('heading', { name: 'Assumptions', exact: true, includeHidden: true })).toBeAttached()
  await page.waitForFunction(() => window.reminderLooked)
}

async function noLine(page: Page) {
  await looked(page)
  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
}

/** Comes back to the app on another day. */
async function returnOn(page: Page, day: string) {
  await setDay(page, day)
  await page.reload()
}

async function changePlan(page: Page, inflation = '4') {
  await showSide(page, 'Plan')
  const field = page.getByLabel('Inflation per year', { exact: true })
  await field.fill(inflation)
  await field.press('Enter')
  await expect(page.getByText('Saved', { exact: true }).first()).toBeAttached()
  await showSide(page, 'Results')
}

async function download(page: Page, press: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent('download'), press()])
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') }
}

async function saveFromSettings(page: Page) {
  await button(page, 'Settings').click()
  await download(page, () => settings(page).getByRole('button', { name: 'Save a full backup' }).click())
  await expect(settings(page).getByText(/^Last backup: /)).toBeVisible()
  await settings(page).getByRole('button', { name: 'Close' }).click()
  await noDialog(page)
}

test('says nothing for 30 days, and on day 31 that the plan was never backed up', async ({ page }) => {
  await open(page)
  await noLine(page)
  expect(await stored(page, 'futurelab.backupClock')).toBe(FIRST)

  await returnOn(page, DAY_30)
  await noLine(page)

  await returnOn(page, DAY_31)

  await expect(sentence(page, NEVER)).toBeVisible()
  await expect(inLine(page, 'Save a full backup')).toBeEnabled()
  await expect(inLine(page, 'Dismiss')).toBeVisible()
})

test('finds a changed plan 31 days after a backup, and saves a full backup from the line', async ({ page }) => {
  await noShareSheet(page)
  await open(page)
  await saveFromSettings(page)

  await returnOn(page, DAY_31)
  await noLine(page)
  await changePlan(page)
  await expect(sentence(page, since('January 15, 2027'))).toBeVisible()

  const file = await download(page, () => inLine(page, 'Save a full backup').click())

  const name = `futurelab-backup-${DAY_31}.json`
  expect(file.name).toBe(name)
  const read = readBackup(file.text)
  expect(read.ok && read.backup.kind).toBe('full')
  await expect(sentence(page, made(name))).toBeVisible()
  await expect(line(page).getByRole('button')).toHaveText(['Dismiss'])
  await button(page, 'Settings').click()
  await expect(settings(page).getByText('Last backup: February 15, 2027.', { exact: true })).toBeVisible()
  await settings(page).getByRole('button', { name: 'Close' }).click()
  await noDialog(page)

  // It stays until it is dismissed, also when the plan is saved again.
  await changePlan(page, '5')
  await expect(sentence(page, made(name))).toBeVisible()
  await inLine(page, 'Dismiss').click()
  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
  expect(await stored(page, 'futurelab.backupReminderHidden')).toBeNull()
})

test('goes away when a backup is saved from Settings', async ({ page }) => {
  await noShareSheet(page)
  await open(page)
  await returnOn(page, DAY_31)
  await expect(sentence(page, NEVER)).toBeVisible()

  await saveFromSettings(page)

  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
})

test('stays dismissed for 30 days, also after a reload', async ({ page }) => {
  await open(page)
  await returnOn(page, DAY_31)

  await inLine(page, 'Dismiss').click()

  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
  await page.reload()
  await noLine(page)
  await returnOn(page, '2027-03-17')
  await noLine(page)
  await returnOn(page, '2027-03-18')
  await expect(sentence(page, NEVER)).toBeVisible()
})

test('is dismissed in another tab at its next check', async ({ context, page }) => {
  await open(page)
  await returnOn(page, DAY_31)
  await expect(sentence(page, NEVER)).toBeVisible()
  const second = await context.newPage()
  await setDay(second, DAY_31)
  await second.goto('./')
  await expect(sentence(second, NEVER)).toBeVisible()

  await inLine(second, 'Dismiss').click()
  await changePlan(second)

  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
})

test('gives way to the notice about a restored backup', async ({ page }) => {
  await open(page)
  await returnOn(page, DAY_31)
  await expect(sentence(page, NEVER)).toBeVisible()
  const plan = savedPlan()
  const content = encodeBackup({
    kind: 'full',
    plans: [{ ...plan, accounts: [{ ...plan.accounts[0]!, openingCents: 4_800_000 }, ...plan.accounts.slice(1)] }],
    versions: [],
    settings: { theme: 'system', dollarMode: 'today' },
    exportedAt: '2027-01-10T12:00:00.000Z',
    appVersion: '0.2.3',
    engineVersion: 2,
  })

  await button(page, 'Settings').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })
  await button(page, 'Replace with the backup').click()
  await noDialog(page)

  await expect(sentence(page, RESTORED)).toBeVisible()
  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
  await expect(button(page, 'Save a full backup')).toHaveCount(0)

  await button(page, 'Dismiss').click()
  await expect(sentence(page, NEVER)).toBeVisible()
})

test('is not shown in read-only mode', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('futurelab.backupClock', '2026-01-01'))
  await open(page, { ...savedPlan(), schemaVersion: NEWER_FORMAT })

  await expect(page.getByRole('alert').getByText('This plan was saved by a newer version')).toBeVisible()
  await expect(page.getByText('Money runs short', { exact: false }).first()).toBeAttached()
  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
})

test('is not shown before there is a plan', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('futurelab.backupClock', '2026-01-01'))
  await setDay(page, FIRST)

  await page.goto('./')

  await expect(page.getByLabel('Birth month')).toBeVisible()
  await expect(page.getByText(ANY_LINE)).toHaveCount(0)
})

test('asks quietly, and fits the screen down to 320px', async ({ page }) => {
  await open(page)
  await returnOn(page, DAY_31)
  await expect(inLine(page, 'Save a full backup')).toBeEnabled()

  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(line(page)).not.toContainText(/risk|lose|lost|warning|\bdays?\b/i)
  const text = await page.locator('body').evaluate((body) => getComputedStyle(body).color)
  await expect(sentence(page, NEVER)).toHaveCSS('color', text)
  for (const name of ['Save a full backup', 'Dismiss']) {
    await expect(inLine(page, name)).toHaveCSS('color', text)
    await expect(inLine(page, name)).toHaveCSS('border-top-width', '1px')
  }
  await checkScreen(page)

  await page.setViewportSize({ width: 320, height: 640 })
  await expect(sentence(page, NEVER)).toBeVisible()
  await checkScreen(page)
})

test.describe('with a share sheet', () => {
  test.beforeEach(async ({ page }) => {
    await shareSheet(page)
    await open(page)
    await returnOn(page, DAY_31)
    await expect(inLine(page, 'Save a full backup')).toBeEnabled()
  })

  test('is busy while the file is made, then names the file', async ({ page }) => {
    await page.evaluate(() => (window.shareResult = 'hold'))

    await inLine(page, 'Save a full backup').click()

    await expect(inLine(page, 'Making the file…')).toBeDisabled()
    await expect(inLine(page, 'Making the file…')).toBeFocused()
    await expect(inLine(page, 'Dismiss')).toBeDisabled()
    await expect.poll(() => page.evaluate(() => !!window.finishShare)).toBe(true)
    await page.evaluate(() => window.finishShare!())

    await expect(sentence(page, made(`futurelab-backup-${DAY_31}.json`))).toBeVisible()
    expect((await page.evaluate(() => window.shared))!.duringPress).toBe(true)
    await checkScreen(page)
  })

  test('notes nothing when the sheet is closed', async ({ page }) => {
    await page.evaluate(() => (window.shareResult = 'cancel'))

    await inLine(page, 'Save a full backup').click()

    await expect.poll(() => page.evaluate(() => window.shared?.name)).toBe(`futurelab-backup-${DAY_31}.json`)
    await expect(inLine(page, 'Save a full backup')).toBeEnabled()
    await expect(sentence(page, NEVER)).toBeVisible()
    expect(await stored(page, 'futurelab.lastBackup')).toBeNull()
  })

  test('says that the data is unchanged when the file could not be handed over', async ({ page }) => {
    await page.evaluate(() => (window.shareResult = 'fail'))

    await inLine(page, 'Save a full backup').click()

    await expect(sentence(page, FAILED)).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(inLine(page, 'Save a full backup')).toBeEnabled()
    expect(await stored(page, 'futurelab.lastBackup')).toBeNull()
    await checkScreen(page)

    await inLine(page, 'Dismiss').click()
    await expect(page.getByText(ANY_LINE)).toHaveCount(0)
    expect(await stored(page, 'futurelab.backupReminderHidden')).toBe(DAY_31)
  })
})
