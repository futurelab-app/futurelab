import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { PLAN_SCHEMA_VERSION, type PlanDoc } from '../../src/domain/plan'
import type { PlanVersion } from '../../src/domain/planVersion'
import {
  CURRENT_DATABASE,
  NEWER_FORMAT,
  otherTab,
  storedRecords,
  storedVersions,
  writePlan,
  writeVersions,
} from './database'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'
import { answer, ANSWERS, RESULT, savedPlan } from './starter'

const EXPLAINED = 'The app keeps the last 10, counting any added from a backup. The oldest is dropped.'
const NONE = 'No earlier versions yet. One is kept before a restore, a balance update or starting over.'
const UNREADABLE = "Earlier versions couldn't be read. Your current plan is unaffected."
const UNOPENABLE = "Can't be opened by this version."
const BEFORE_TAX = 'Results are before tax. Taxes will make them look worse.'
const KEPT = 'Your current plan is kept under Earlier versions.'
const RECOVERED = 'Earlier version recovered.'
const NOT_RECOVERED = 'Not recovered. Your data is unchanged. Free up device storage, then try again.'
const NOT_KEPT = 'What you typed in the first questions is not kept.'
const HELD_HERE = 'Save or discard your changes first.'
const HELD_ELSEWHERE = 'Another FutureLab tab has unsaved changes. Save them there first.'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const section = (page: Page) => settings(page).getByRole('region', { name: 'Earlier versions', exact: true })
const rows = (page: Page) => section(page).getByRole('listitem')
const preview = (page: Page) => page.getByRole('dialog', { name: 'Recover a version', exact: true })
const column = (page: Page, name: string) => preview(page).getByRole('region', { name, exact: true })

/** A time on this device's clock, so that what is shown for it does not depend on the time zone. */
const at = (day: number) => new Date(2026, 11, day, 14, 5).toISOString()
const shownAt = (day: number) => `December ${day}, 2026, 2:05 PM`
const view = (page: Page, day: number) => button(page, `View version from ${shownAt(day)}`)

/** The plan of the answers with other cash, so that the plans can be told apart. */
function withCash(cents: number): PlanDoc {
  const plan = savedPlan()
  return { ...plan, accounts: [{ ...plan.accounts[0]!, openingCents: cents }, ...plan.accounts.slice(1)] }
}

/** Its net worth is $1,000 for each day of its date. */
const version = (day: number, reason: PlanVersion['reason'] = 'restart') => ({
  savedAt: at(day),
  reason,
  plan: withCash(day * 100_000),
})

const content = (plan: PlanDoc) => ({ ...plan, revision: 0, changedAt: null })

/** Stores a plan and versions before the app starts, or versions alone once it has made the database. */
async function open(page: Page, record: object | null = savedPlan(), versions: object[] = []) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  if (record) {
    const other = await otherTab(page.context())
    await writePlan(other, record, CURRENT_DATABASE)
    await writeVersions(other, versions)
    await other.close()
    await page.goto('./')
    await expect(button(page, 'Settings')).toBeVisible()
  } else {
    await page.goto('./')
    await expect(page.getByLabel('Birth month')).toBeVisible()
    await writeVersions(page, versions)
    await page.reload()
    await expect(page.getByLabel('Birth month')).toBeVisible()
  }
}

/** A dialog that is still fading has focus guards, which carry the name of the button that opened it. */
const noDialog = (page: Page) =>
  expect(page.locator('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')).toHaveCount(0)

async function openSettings(page: Page) {
  await noDialog(page)
  await button(page, 'Settings').click()
  await expect(settings(page)).toBeVisible()
  await grown(settings(page))
}

/** It grows into place, so measuring waits for the end of that. */
const grown = (dialog: ReturnType<typeof settings>) =>
  dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))

async function everything(page: Page) {
  const versions = (await storedVersions(page)) as (PlanVersion & { seq: number })[]
  return {
    plans: JSON.parse(await storedRecords(page)) as PlanDoc[],
    versions: versions
      .map(({ savedAt, reason, plan }) => ({ savedAt, reason, plan }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
  }
}

/** A second tab that runs the app. */
async function secondTab(page: Page) {
  const second = await page.context().newPage()
  await second.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await second.goto('./')
  await expect(button(second, 'Settings')).toBeVisible()
  await showSide(second, 'Plan')
  return second
}

/** Starts an account in the plan and leaves it unsaved. */
async function typeAnAccount(page: Page) {
  await button(page, 'Add account').click()
  await page.getByRole('form').getByLabel('Name').fill('Spare')
}

test('says that there are no earlier versions yet', async ({ page }) => {
  await open(page)
  await openSettings(page)

  await expect(sentence(page, EXPLAINED)).toBeVisible()
  await expect(sentence(page, NONE)).toBeVisible()
  await expect(rows(page)).toHaveCount(0)
})

test('offers no earlier versions on the starter form while there are none', async ({ page }) => {
  await open(page, null)

  await expect(button(page, 'Restore a backup file')).toBeVisible()
  await expect(button(page, 'Open earlier versions')).toHaveCount(0)
})

test('shows one version beside the plan here, and leaves both when it is not taken', async ({ page }) => {
  await open(page, savedPlan(), [version(3, 'startOver')])
  const before = await everything(page)
  await openSettings(page)

  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText(shownAt(3))
  await expect(rows(page)).toContainText('Before starting over')
  await expect(rows(page)).toContainText('Net worth $3,000, before tax')
  await view(page, 3).click()

  await expect(preview(page)).toBeVisible()
  await expect(settings(page)).toHaveCount(0)
  await expect(sentence(page, BEFORE_TAX)).toBeVisible()
  await expect(sentence(page, KEPT)).toBeVisible()
  await expect(column(page, 'On this device now')).toContainText('$24,000')
  await expect(column(page, 'Earlier version')).toContainText('$3,000')
  await expect(preview(page).locator('dt', { hasText: 'Earlier versions' })).toHaveCount(0)
  await expect(button(page, 'Recover this version')).toBeVisible()
  await expect(button(page, 'Keep what I have')).toBeFocused()
  await grown(preview(page))
  await checkScreen(page)

  await page.keyboard.press('Enter')

  await noDialog(page)
  await expect(button(page, 'Settings')).toBeFocused()
  expect(await everything(page)).toEqual(before)
})

test('recovers the oldest of ten, keeps ten with the replaced plan first, and can undo', async ({ page }) => {
  const reasons = ['restore', 'restart', 'startOver', 'recovery'] as const
  await open(
    page,
    savedPlan(),
    Array.from({ length: 10 }, (_, index) => version(index + 1, reasons[index % reasons.length])),
  )
  await openSettings(page)

  await expect(rows(page)).toHaveCount(10)
  await expect(rows(page).first()).toContainText(shownAt(10))
  await expect(rows(page).last()).toContainText(shownAt(1))
  await expect(rows(page).filter({ hasText: /Net worth \$[\d,]+, before tax/ })).toHaveCount(10)
  for (const reason of [
    'Before restoring a backup',
    'Before updating balances',
    'Before starting over',
    'Before recovering a version',
  ]) {
    await expect(rows(page).filter({ hasText: reason }).first()).toBeAttached()
  }
  await checkScreen(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await checkScreen(page)

  await view(page, 1).click()
  await button(page, 'Recover this version').click()
  await noDialog(page)

  await expect(sentence(page, RECOVERED)).toBeVisible()
  const after = await everything(page)
  expect(after.plans.map(content)).toEqual([content(version(1).plan)])
  expect(after.versions).toHaveLength(10)
  expect(after.versions[0]!.reason).toBe('recovery')
  expect(content(after.versions[0]!.plan)).toEqual(content(savedPlan()))

  await button(page, 'Undo').click()

  await expect(sentence(page, RECOVERED)).toHaveCount(0)
  expect((await everything(page)).plans.map(content)).toEqual([content(savedPlan())])
})

test('opens and recovers a version stored in an older format', async ({ page }) => {
  const old = JSON.parse(await readFile('tests/fixtures/plan-format-1.json', 'utf8')) as object
  await open(page, savedPlan(), [{ savedAt: at(2), reason: 'restore', plan: old }])
  await openSettings(page)

  await expect(rows(page)).toContainText('Net worth $108,000, before tax')
  await view(page, 2).click()
  await button(page, 'Recover this version').click()
  await noDialog(page)

  const [plan] = (await everything(page)).plans
  expect(plan!.schemaVersion).toBe(PLAN_SCHEMA_VERSION)
  expect(plan!.accounts.map(({ name }) => name)).toEqual(['Cash', 'Index fund'])
})

test('says that a version of a newer format cannot be opened, and gives it no button', async ({ page }) => {
  await open(page, savedPlan(), [
    version(1),
    { savedAt: at(2), reason: 'restart', plan: { ...savedPlan(), schemaVersion: NEWER_FORMAT } },
  ])
  await openSettings(page)

  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toContainText(UNOPENABLE)
  await expect(rows(page).first()).not.toContainText('Net worth')
  await expect(rows(page).first().getByRole('button')).toHaveCount(0)
  await expect(view(page, 1)).toBeEnabled()
})

test('turns "View" off while the stored plan is from a newer version', async ({ page }) => {
  await open(page, { ...savedPlan(), schemaVersion: NEWER_FORMAT }, [version(1)])
  await openSettings(page)

  await expect(view(page, 1)).toBeDisabled()
})

test('says that the list could not be read', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  await page.evaluate(() => {
    for (const method of ['getAll', 'openCursor'] as const) {
      const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
      IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.name === 'versions') throw new DOMException('', 'UnknownError')
        return real.apply(this, args)
      } as never
    }
  })

  await openSettings(page)

  await expect(section(page).getByRole('alert')).toHaveText(UNREADABLE)
  await expect(rows(page)).toHaveCount(0)
})

test('shows two placeholders while storage is still opening', async ({ page }) => {
  // An open that is never answered.
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest
  })
  await page.goto('./')

  await openSettings(page)

  await expect(section(page).locator('[aria-busy="true"] [data-slot="skeleton"]')).toHaveCount(2)
  await expect(rows(page)).toHaveCount(0)
})

test('recovers nothing while something here is unsaved, and goes to it', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  await showSide(page, 'Plan')
  await typeAnAccount(page)
  const before = await everything(page)
  await openSettings(page)

  await view(page, 1).click()

  await expect(rows(page).getByRole('alert')).toHaveText(HELD_HERE)
  await expect(preview(page)).toHaveCount(0)

  await button(page, 'Go to the change').click()

  await noDialog(page)
  await expect(page.getByRole('form').locator(':focus')).toHaveCount(1)
  await expect(page.getByRole('form').getByLabel('Name')).toHaveValue('Spare')
  expect(await everything(page)).toEqual(before)
})

test('recovers nothing while another tab has unsaved changes, also when they start later', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const second = await secondTab(page)
  const before = await everything(page)
  await openSettings(page)
  await view(page, 1).click()
  await expect(preview(page)).toBeVisible()
  await typeAnAccount(second)

  await button(page, 'Recover this version').click()

  await expect(preview(page).getByRole('alert')).toHaveText(HELD_ELSEWHERE)
  expect(await everything(page)).toEqual(before)

  await button(page, 'Keep what I have').click()
  await openSettings(page)
  await view(page, 1).click()

  await expect(rows(page).getByRole('alert')).toHaveText(HELD_ELSEWHERE)
  await expect(preview(page)).toHaveCount(0)
  expect(await everything(page)).toEqual(before)
})

test('changes nothing when storage is full', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const before = await everything(page)
  await openSettings(page)
  await view(page, 1).click()
  await expect(preview(page)).toBeVisible()
  // Only the plan itself does not fit, so the version written before it has to be taken back.
  await page.evaluate(() => {
    const { add } = IDBObjectStore.prototype
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'plans') throw new DOMException('No room', 'QuotaExceededError')
      return add.apply(this, args)
    }
  })

  await button(page, 'Recover this version').click()

  await expect(preview(page).getByRole('alert')).toHaveText(NOT_RECOVERED)
  expect(await everything(page)).toEqual(before)
})

test('opens at the versions from the starter form, and recovers one there', async ({ page }) => {
  await open(page, null, [version(4)])
  await expect(button(page, 'Open earlier versions')).toBeVisible()
  await checkScreen(page)
  await answer(page, ANSWERS)
  await button(page, 'Open earlier versions').click()

  await expect(settings(page).getByRole('heading', { name: 'Earlier versions', exact: true })).toBeFocused()
  await expect(view(page, 4)).toBeInViewport()
  await view(page, 4).click()

  await expect(column(page, 'On this device now')).toHaveCount(0)
  await expect(sentence(page, KEPT)).toHaveCount(0)
  await expect(sentence(page, NOT_KEPT)).toBeVisible()
  await button(page, 'Keep what I have').click()
  await noDialog(page)
  await expect(button(page, 'Open earlier versions')).toBeFocused()

  await button(page, 'Open earlier versions').click()
  await view(page, 4).click()
  await button(page, 'Recover this version').click()
  await noDialog(page)

  await expect(sentence(page, RECOVERED)).toBeVisible()
  await expect(button(page, 'Undo')).toHaveCount(0)
  await expect(button(page, 'Show my projection')).toHaveCount(0)
  await expect(sentence(page, RESULT)).toHaveCount(0)
  expect((await everything(page)).plans.map(content)).toEqual([content(version(4).plan)])

  await button(page, 'Dismiss').click()
  await expect(sentence(page, RECOVERED)).toHaveCount(0)
})
