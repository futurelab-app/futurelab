import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { readBackup } from '../../src/domain/backup'
import { CURRENT_DATABASE, NEWER_FORMAT, storedRecords, storedVersions, writePlan, writeVersions } from './database'
import { expect, test } from './fixtures'
import { checkScreen, otherTab, showSide } from './screens'
import { noShareSheet, shareSheet } from './sharing'
import { savedPlan } from './starter'

const NONE_YET = 'No backup yet.'
const SAVED_ON = 'Last backup: January 15, 2027.'
const NO_PLAN = 'There is no plan to save yet.'
const FAILED = "The backup file couldn't be made. Your data is unchanged. Try again."
const EXPLAINED =
  'A full backup holds your plan, your earlier versions with their older balances, and your settings. A single-plan file holds only the current plan. Neither is locked with a password, so keep it somewhere private.'
const FULL_NAME = 'futurelab-backup-2027-01-15.json'
const PLAN_NAME = 'futurelab-plan-2027-01-15.json'
const made = (name: string) => `Backup file made: ${name}. Check that it is where you keep your files.`

const VERSION = { savedAt: '2026-12-01T00:00:00.000Z', reason: 'restart', plan: savedPlan() }
/** One this app cannot open, which would get the whole file refused if it went in. */
const UNOPENABLE = { savedAt: '2026-12-02T00:00:00.000Z', reason: 'restore', plan: { schemaVersion: 2 } }

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const backup = (page: Page) => settings(page).getByRole('region', { name: 'Backup', exact: true })
const sentence = (page: Page, text: string) => backup(page).getByText(text, { exact: true })
const fullButton = (page: Page) => button(page, 'Save a full backup')
const planButton = (page: Page) => button(page, 'Save this plan only')
const lastBackup = (page: Page) => page.evaluate(() => localStorage.getItem('futurelab.lastBackup'))

async function open(page: Page, record: object = savedPlan(), versions: object[] = []) {
  const other = await otherTab(page.context())
  await writePlan(other, record, CURRENT_DATABASE)
  await writeVersions(other, versions)
  await other.close()
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(button(page, 'Settings')).toBeVisible()
}

async function openSettings(page: Page) {
  await button(page, 'Settings').click()
  await expect(settings(page)).toBeVisible()
  // It grows into place, so measuring waits for the end of that.
  await settings(page).evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  )
}

async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') }
}

function read(text: string) {
  const result = readBackup(text)
  if (!result.ok) throw new Error(result.reason)
  return result.backup
}

test('downloads a full backup and a single plan that both read back', async ({ page }) => {
  await noShareSheet(page)
  await open(page, savedPlan(), [VERSION, UNOPENABLE])
  const stored = await storedRecords(page)
  await openSettings(page)
  await button(page, 'Dark').click()
  await button(page, 'Close').click()
  await button(page, "Today's dollars").waitFor()
  await button(page, 'Future dollars').click()
  await openSettings(page)
  await expect(sentence(page, NONE_YET)).toBeVisible()
  await expect(sentence(page, EXPLAINED)).toBeVisible()

  const full = await download(page, 'Save a full backup')

  expect(full.name).toBe(FULL_NAME)
  const whole = read(full.text)
  expect(whole.plans).toEqual(JSON.parse(stored))
  expect(whole.versions).toEqual([VERSION])
  expect(whole.settings).toEqual({ theme: 'dark', dollarMode: 'future' })
  await expect(backup(page).getByRole('status')).toHaveText(made(FULL_NAME))
  await expect(sentence(page, SAVED_ON)).toBeVisible()
  expect(JSON.parse((await lastBackup(page))!)).toMatchObject({ planId: savedPlan().id, revision: 1 })

  const single = await download(page, 'Save this plan only')

  expect(single.name).toBe(PLAN_NAME)
  expect(read(single.text)).toMatchObject({ kind: 'plan', plans: JSON.parse(stored), versions: [], settings: null })
  expect(Object.keys(JSON.parse(single.text))).not.toContain('versions')
  expect(Object.keys(JSON.parse(single.text))).not.toContain('settings')
  await expect(backup(page).getByRole('status')).toHaveText(made(PLAN_NAME))
  await expect(backup(page)).not.toContainText(/safe|secure|permanent/i)

  // Making a file changes nothing that is stored.
  expect(await storedRecords(page)).toBe(stored)
  expect(await storedVersions(page)).toHaveLength(2)

  await page.reload()
  await openSettings(page)
  await expect(sentence(page, SAVED_ON)).toBeVisible()
})

test('writes the plan as it is at the press, after another tab changed it', async ({ context, page }) => {
  await noShareSheet(page)
  await open(page)
  await openSettings(page)
  await expect(fullButton(page)).toBeEnabled()
  const other = await context.newPage()
  await other.goto('./')
  await expect(button(other, 'Settings')).toBeVisible()
  await showSide(other, 'Plan')

  await other.getByLabel('Inflation per year', { exact: true }).fill('4')
  await other.getByLabel('Inflation per year', { exact: true }).press('Enter')
  await expect.poll(() => storedRecords(page)).toContain('0.04')

  await expect
    .poll(async () => read((await download(page, 'Save this plan only')).text).plans[0]!.assumptions.inflation.value)
    .toBe(0.04)
})

test('has nothing to save before there is a plan', async ({ page }) => {
  await page.goto('./')
  await openSettings(page)

  await expect(sentence(page, NO_PLAN)).toBeVisible()
  await expect(sentence(page, NONE_YET)).toBeVisible()
  await expect(fullButton(page)).toBeDisabled()
  await expect(planButton(page)).toBeDisabled()
})

test('says there is no backup where the note of one is damaged', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('futurelab.lastBackup', '{"at":"soon"'))
  await open(page)
  await openSettings(page)

  await expect(sentence(page, NONE_YET)).toBeVisible()
})

test.describe('with a share sheet', () => {
  test.beforeEach(async ({ page }) => {
    await shareSheet(page)
    await open(page)
    await openSettings(page)
  })

  test('hands the file over within the press, and notes the backup once it is shared', async ({ page }) => {
    await page.evaluate(() => (window.shareResult = 'hold'))

    await fullButton(page).click()

    // Busy until the sheet is done with, and nothing is noted yet.
    await expect(button(page, 'Making the file…')).toBeDisabled()
    await expect(button(page, 'Making the file…')).toBeFocused()
    await expect(planButton(page)).toBeDisabled()
    expect(await lastBackup(page)).toBeNull()
    await expect.poll(() => page.evaluate(() => !!window.finishShare)).toBe(true)
    await page.evaluate(() => window.finishShare!())

    await expect(backup(page).getByRole('status')).toHaveText(made(FULL_NAME))
    await expect(sentence(page, SAVED_ON)).toBeVisible()
    const shared = (await page.evaluate(() => window.shared))!
    expect(shared).toMatchObject({ name: FULL_NAME, type: 'application/json', duringPress: true })
    expect(read(shared.text).plans).toEqual([savedPlan()])
  })

  test('notes nothing when the sheet is closed', async ({ page }) => {
    await page.evaluate(() => (window.shareResult = 'cancel'))

    await planButton(page).click()

    await expect.poll(() => page.evaluate(() => window.shared?.name)).toBe(PLAN_NAME)
    await expect(planButton(page)).toBeEnabled()
    await expect(backup(page).getByRole('status')).toHaveText('')
    await expect(backup(page).getByRole('alert')).toHaveCount(0)
    await expect(sentence(page, NONE_YET)).toBeVisible()
    expect(await lastBackup(page)).toBeNull()
  })

  test('says that the data is unchanged when the file could not be handed over', async ({ page }) => {
    const before = await storedRecords(page)
    await page.evaluate(() => (window.shareResult = 'fail'))

    await fullButton(page).click()

    await expect(backup(page).getByRole('alert')).toHaveText(FAILED)
    await expect(sentence(page, NONE_YET)).toBeVisible()
    expect(await lastBackup(page)).toBeNull()
    expect(await storedRecords(page)).toBe(before)
    await checkScreen(page)

    await page.evaluate(() => (window.shareResult = 'done'))
    await fullButton(page).click()
    await expect(backup(page).getByRole('alert')).toHaveCount(0)
    await expect(sentence(page, SAVED_ON)).toBeVisible()
  })
})

test('hands a copy of unreadable data to the share sheet within the press', async ({ page }) => {
  await shareSheet(page)
  const damaged = { id: 'plan-1', schemaVersion: 2, revision: 1, accounts: 'damaged' }
  await open(page, damaged)
  const copy = button(page, 'Save a copy of the stored data')
  await expect(copy).toBeEnabled()
  await page.evaluate(() => (window.shareResult = 'fail'))

  await copy.click()
  await expect(page.getByRole('alert')).toHaveText(FAILED)
  await page.evaluate(() => (window.shareResult = 'done'))
  await copy.click()

  const name = 'futurelab-stored-data-2027-01-15.json'
  await expect(page.getByRole('status').filter({ hasText: 'Backup' })).toHaveText(made(name))
  const shared = (await page.evaluate(() => window.shared))!
  expect(shared).toMatchObject({ name, duringPress: true })
  expect(JSON.parse(shared.text).plans).toEqual([damaged])
  expect(await lastBackup(page)).toBeNull()
  await checkScreen(page)
})

test('saves a newer plan as it is stored, and notes no backup', async ({ page }) => {
  await noShareSheet(page)
  const record = { ...savedPlan(), schemaVersion: NEWER_FORMAT }
  await open(page, record)
  await expect(page.getByRole('alert').getByText('This plan was saved by a newer version')).toBeVisible()
  await openSettings(page)

  const full = await download(page, 'Save a full backup')

  expect(full.name).toBe(FULL_NAME)
  expect(JSON.parse(full.text).plans).toEqual([record])
  expect(readBackup(full.text)).toEqual({ ok: false, reason: 'newer' })
  await expect(backup(page).getByRole('status')).toHaveText(made(FULL_NAME))
  expect(await lastBackup(page)).toBeNull()
  await expect(sentence(page, NONE_YET)).toBeVisible()
})

test('passes the screen checks before and after a backup', async ({ page }) => {
  await noShareSheet(page)
  await open(page)
  await openSettings(page)
  await expect(fullButton(page)).toBeEnabled()
  await checkScreen(page)

  await download(page, 'Save a full backup')
  await expect(sentence(page, SAVED_ON)).toBeVisible()
  await checkScreen(page)
})

test('turns restore off while the stored plan is from a newer version', async ({ page }) => {
  await open(page, { ...savedPlan(), schemaVersion: NEWER_FORMAT })
  await openSettings(page)
  const restore = button(page, 'Restore a backup file')
  let choosers = 0
  page.on('filechooser', () => choosers++)

  await expect(backup(page).getByRole('button')).toHaveText([
    'Save a full backup',
    'Save this plan only',
    'Restore a backup file',
  ])
  await expect(restore).toBeDisabled()
  await expect(restore).toHaveAccessibleDescription('Update FutureLab to restore.')
  await expect(sentence(page, 'Update FutureLab to restore.')).toBeVisible()
  await restore.click({ force: true })
  expect(choosers).toBe(0)
  await checkScreen(page)
})
