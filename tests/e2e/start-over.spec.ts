import type { BrowserContext, Page } from '@playwright/test'
import { encodeBackup } from '../../src/domain/backup'
import type { PlanDoc } from '../../src/domain/plan'
import { DATA_FACTS } from '../../src/shared/dataFacts'
import { CURRENT_DATABASE, NEWER_FORMAT, storedRecords, storedVersions, writePlan } from './database'
import { expect, test } from './fixtures'
import { otherTab } from './screens'
import { noShareSheet } from './sharing'
import { answer, ANSWERS, createPlan, RESULT, savedPlan, submit } from './starter'

const KEY = 'futurelab.dataExplained'
const TITLE = 'Your data stays on this device'
const QUESTION = 'Do you want to start over with your real numbers?'
const AGAIN = 'Start over with real numbers?'
const AGAIN_BODY =
  'The first questions open. Your current plan stays until you finish them, then moves to Earlier versions.'
const UNTIL_FINISHED = 'Your current plan stays until you finish.'
const READY = 'Your new plan is ready. The old one is kept under Earlier versions.'
const NOT_REPLACED =
  'Your plan was not replaced. Free up device storage, then try again. Your current plan is unchanged.'
const CHANGED = 'This plan changed in another tab. Your answers are still here.'
const ELSEWHERE = 'Another FutureLab tab has unsaved changes. Save them there first.'

// What someone enters with their own numbers, as far as this test has any.
const NEW_ANSWERS = { ...ANSWERS, cash: '100,000', investments: '500,000', spending: '24,000' }
const NEW_RESULT = 'Your money lasts until age 95.'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const explanation = (page: Page) => page.getByRole('dialog', { name: TITLE, exact: true })
const second = (page: Page) => page.getByRole('alertdialog', { name: AGAIN, exact: true })
const discard = (page: Page) => page.getByRole('alertdialog', { name: 'Discard your changes?', exact: true })
const heading = (page: Page) => page.getByRole('heading', { level: 2, name: 'Start your plan', exact: true })
const oldResult = (page: Page) => sentence(page, RESULT)

const answered = (page: Page) => page.evaluate((key) => localStorage.getItem(key) !== null, KEY)

/** Everything stored, so that any write at all shows. */
const stored = async (page: Page) => ({ plans: await storedRecords(page), versions: await storedVersions(page) })

const plans = async (page: Page) => JSON.parse(await storedRecords(page)) as PlanDoc[]

/** A plan from before the explanation, so nothing says it was read. */
async function openUnexplained(page: Page, context: BrowserContext, plan: PlanDoc = savedPlan()) {
  const other = await otherTab(context)
  await writePlan(other, plan, CURRENT_DATABASE, { explained: false })
  await other.close()
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
}

async function openFirstQuestions(page: Page, context: BrowserContext) {
  await openUnexplained(page, context)
  await button(page, 'Start over').click()
  await second(page).getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(sentence(page, UNTIL_FINISHED)).toBeVisible()
}

/** After a reload, the old plan is on screen and nothing asks about the data. */
async function staysAnswered(page: Page, result = RESULT) {
  await page.reload()
  await expect(sentence(page, result)).toBeVisible()
  await expect(explanation(page)).toHaveCount(0)
}

test('explains once where the data lives, and keeping the plan is the default', async ({ page, context }) => {
  await openUnexplained(page, context)
  const dialog = explanation(page)
  await expect(dialog).toBeVisible()
  await expect(oldResult(page)).toBeAttached()
  const before = await stored(page)

  await expect(dialog.getByRole('listitem')).toHaveText([...DATA_FACTS])
  await expect(dialog.getByText(QUESTION, { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button')).toHaveText(['Keep this plan', 'Start over', 'Save a full backup first'])
  await expect(button(page, 'Keep this plan')).toBeFocused()
  // A press beside the dialog is no answer.
  await page.mouse.click(2, 2)
  await expect(dialog).toBeVisible()
  expect(await answered(page)).toBe(false)

  await button(page, 'Keep this plan').click()

  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
  expect(await stored(page)).toEqual(before)
  await staysAnswered(page)
})

test('takes Escape as keeping the plan', async ({ page, context }) => {
  await openUnexplained(page, context)
  await expect(button(page, 'Keep this plan')).toBeFocused()
  const before = await stored(page)

  await page.keyboard.press('Escape')

  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
  expect(await stored(page)).toEqual(before)
  await staysAnswered(page)
})

for (const how of ['the button', 'Escape'] as const) {
  test(`keeps the plan from the second question too, by ${how}`, async ({ page, context }) => {
    await openUnexplained(page, context)
    await button(page, 'Start over').click()
    await expect(second(page).getByText(AGAIN_BODY, { exact: true })).toBeVisible()
    const keep = second(page).getByRole('button', { name: 'Keep this plan', exact: true })
    await expect(keep).toBeFocused()
    const before = await stored(page)

    if (how === 'Escape') await page.keyboard.press('Escape')
    else await keep.click()

    await expect(second(page)).toHaveCount(0)
    await expect(sentence(page, UNTIL_FINISHED)).toHaveCount(0)
    expect(await stored(page)).toEqual(before)
    await staysAnswered(page)
  })
}

test('is not shown for a plan made with the first form', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')

  await createPlan(page)

  await expect(explanation(page)).toHaveCount(0)
  await expect.poll(() => answered(page)).toBe(true)
  await staysAnswered(page)
})

test('is not shown for a plan restored from the first form', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  const content = encodeBackup({
    kind: 'full',
    plans: [savedPlan()],
    versions: [],
    settings: { theme: 'system', dollarMode: 'today' },
    exportedAt: '2027-01-10T12:00:00.000Z',
    appVersion: '0.3.0',
    engineVersion: 2,
  })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })

  await button(page, 'Restore this backup').click()

  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
  await expect(oldResult(page)).toBeVisible()
  await expect(explanation(page)).toHaveCount(0)
  await expect.poll(() => answered(page)).toBe(true)
  await staysAnswered(page)
})

test('opens the first questions on starting over, and writes nothing', async ({ page, context }) => {
  await openUnexplained(page, context)
  await expect(explanation(page)).toBeVisible()
  const before = await stored(page)

  await button(page, 'Start over').click()
  await second(page).getByRole('button', { name: 'Start over', exact: true }).click()

  await expect(heading(page)).toBeFocused()
  await expect(sentence(page, UNTIL_FINISHED)).toBeVisible()
  await expect(page.getByRole('region', { name: TITLE, exact: true }).getByRole('listitem')).toHaveText([...DATA_FACTS])
  for (const name of ['Cash balance', 'Yearly spending']) await expect(field(page, name)).toHaveValue('')
  await expect(button(page, 'Keep my current plan')).toBeVisible()
  await expect(button(page, 'Restore a backup file')).toHaveCount(0)
  await expect(button(page, 'Open earlier versions')).toHaveCount(0)
  const below = (await button(page, 'Keep my current plan').boundingBox())!
  expect(below.y).toBeGreaterThan((await button(page, 'Show my projection').boundingBox())!.y)
  expect(await stored(page)).toEqual(before)
  expect(await answered(page)).toBe(false)
})

test('keeps the old plan as an earlier version once finished, and Undo brings it back', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  const [old] = await plans(page)

  await answer(page, NEW_ANSWERS)
  await submit(page)

  await expect(sentence(page, READY)).toBeVisible()
  await expect(sentence(page, NEW_RESULT)).toBeVisible()
  // The verdict has focus.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.querySelector('[aria-atomic]'))).toBe(true)
  await expect(explanation(page)).toHaveCount(0)
  const [replacement] = await plans(page)
  expect(replacement!.accounts.map((account) => account.openingCents)).toEqual([10_000_000, 50_000_000])
  expect(await storedVersions(page)).toMatchObject([{ reason: 'startOver', plan: old }])
  expect(await answered(page)).toBe(true)

  await button(page, 'Undo').click()

  await expect(oldResult(page)).toBeVisible()
  const [back] = await plans(page)
  expect(back!.accounts).toEqual(old!.accounts)
  expect(back!.expenses).toEqual(old!.expenses)
  await staysAnswered(page)
})

test('returns to the plan at once when nothing was typed', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  const before = await stored(page)

  await button(page, 'Keep my current plan').click()

  await expect(oldResult(page)).toBeVisible()
  await expect(discard(page)).toHaveCount(0)
  await expect(explanation(page)).toHaveCount(0)
  expect(await stored(page)).toEqual(before)
  await staysAnswered(page)
})

test('asks before dropping typed answers, then keeps the current plan', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  const before = await stored(page)
  await field(page, 'Cash balance').fill('9,000')

  await button(page, 'Keep my current plan').click()
  await button(page, 'Keep editing').click()

  await expect(discard(page)).toHaveCount(0)
  await expect(field(page, 'Cash balance')).toHaveValue('9,000')

  await button(page, 'Keep my current plan').click()
  await button(page, 'Discard changes').click()

  await expect(oldResult(page)).toBeVisible()
  await expect(explanation(page)).toHaveCount(0)
  expect(await stored(page)).toEqual(before)
  await staysAnswered(page)
})

test('changes nothing on a reload in the middle, and explains again', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  const before = await stored(page)
  await answer(page, NEW_ANSWERS)

  await page.reload()

  await expect(explanation(page)).toBeVisible()
  await expect(oldResult(page)).toBeAttached()
  await expect(sentence(page, UNTIL_FINISHED)).toHaveCount(0)
  expect(await stored(page)).toEqual(before)
})

test('keeps the typed answers when another tab saved, and keeps that latest version', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  await answer(page, NEW_ANSWERS)
  const [old] = await plans(page)
  const [cash, ...others] = old!.accounts
  const latest = { ...old!, revision: old!.revision + 1, accounts: [{ ...cash!, openingCents: 7_700_000 }, ...others] }
  const other = await otherTab(context)
  await writePlan(other, latest, CURRENT_DATABASE)
  await other.close()

  await submit(page)

  await expect(page.getByRole('alert')).toHaveText(CHANGED)
  await expect(field(page, 'Cash balance')).toHaveValue(NEW_ANSWERS.cash)
  expect(await plans(page)).toEqual([latest])
  expect(await storedVersions(page)).toEqual([])

  await button(page, 'Replace the latest version').click()

  await expect(sentence(page, READY)).toBeVisible()
  expect(await storedVersions(page)).toMatchObject([{ reason: 'startOver', plan: latest }])
  expect((await plans(page))[0]!.accounts[0]!.openingCents).toBe(10_000_000)
})

test('says that nothing was replaced when the write fails, and works on a second try', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  await answer(page, NEW_ANSWERS)
  const before = await stored(page)
  await page.evaluate(() => {
    const { add, put } = IDBObjectStore.prototype
    const full = () => {
      throw new DOMException('No room', 'QuotaExceededError')
    }
    IDBObjectStore.prototype.add = full
    IDBObjectStore.prototype.put = full
    Object.assign(window, { makeRoom: () => Object.assign(IDBObjectStore.prototype, { add, put }) })
  })

  await submit(page)

  await expect(page.getByRole('alert')).toHaveText(NOT_REPLACED)
  await expect(field(page, 'Cash balance')).toHaveValue(NEW_ANSWERS.cash)
  expect(await stored(page)).toEqual(before)

  await page.evaluate(() => (window as unknown as { makeRoom(): void }).makeRoom())
  await submit(page)

  await expect(sentence(page, READY)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('holds the replacement back while another tab has unsaved changes', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  await answer(page, NEW_ANSWERS)
  const before = await stored(page)
  const other = await context.newPage()
  await other.goto('./')
  await other.getByRole('button', { name: 'Keep this plan', exact: true }).click()
  if (other.viewportSize()!.width < 1024) await other.getByRole('tab', { name: 'Plan', exact: true }).click()
  await other.getByRole('button', { name: 'Add account', exact: true }).click()
  await other.getByLabel('Name', { exact: true }).fill('Jar')
  await page.bringToFront()

  await submit(page)

  await expect(page.getByRole('alert')).toHaveText(ELSEWHERE)
  expect(await stored(page)).toEqual(before)
})

test('ends the first questions when a backup is restored from Settings meanwhile', async ({ page, context }) => {
  await openFirstQuestions(page, context)
  const content = encodeBackup({
    kind: 'plan',
    plans: [savedPlan()],
    versions: [],
    settings: { theme: 'system', dollarMode: 'today' },
    exportedAt: '2027-01-10T12:00:00.000Z',
    appVersion: '0.3.0',
    engineVersion: 2,
  })
  await button(page, 'Settings').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })

  await button(page, 'Replace with the backup').click()

  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
  await expect(oldResult(page)).toBeVisible()
  await expect(sentence(page, UNTIL_FINISHED)).toHaveCount(0)
  await expect(explanation(page)).toHaveCount(0)
})

test('forgets the answer when all data is deleted', async ({ page, context }) => {
  await openUnexplained(page, context)
  await button(page, 'Keep this plan').click()
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
  expect(await answered(page)).toBe(true)

  await button(page, 'Settings').click()
  await button(page, 'Delete all FutureLab data').click()
  await button(page, 'Delete all data').click()

  await expect(heading(page)).toBeVisible()
  await expect(page.getByRole('region', { name: TITLE, exact: true }).getByRole('listitem')).toHaveText([...DATA_FACTS])
  await expect.poll(() => answered(page)).toBe(false)
  // Focus moves there once Settings has closed, and typing before that would go astray.
  await expect(field(page, 'Birth month')).toBeFocused()
  await createPlan(page)
  await expect.poll(() => answered(page)).toBe(true)
  await expect(explanation(page)).toHaveCount(0)
})

test('leaves the first questions behind when all data is deleted while they are open', async ({ page, context }) => {
  await openFirstQuestions(page, context)

  await button(page, 'Settings').click()
  await button(page, 'Delete all FutureLab data').click()
  await button(page, 'Delete all data').click()

  await expect(field(page, 'Birth month')).toBeFocused()
  await expect(sentence(page, UNTIL_FINISHED)).toHaveCount(0)
  await createPlan(page)
  await expect(oldResult(page)).toBeVisible()
  await expect(sentence(page, UNTIL_FINISHED)).toHaveCount(0)
  await expect(button(page, 'Keep my current plan')).toHaveCount(0)
})

test('is not shown for a plan that can only be read', async ({ page, context }) => {
  await openUnexplained(page, context, { ...savedPlan(), schemaVersion: NEWER_FORMAT } as unknown as PlanDoc)

  await expect(sentence(page, 'This plan was saved by a newer version')).toBeVisible()
  await expect(oldResult(page)).toBeAttached()
  await expect(explanation(page)).toHaveCount(0)
  expect(await answered(page)).toBe(false)
})

test('saves a full backup first and stays open', async ({ page, context }) => {
  await noShareSheet(page)
  await openUnexplained(page, context)
  await expect(explanation(page)).toBeVisible()
  const before = await stored(page)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Save a full backup first').click(),
  ])

  expect(download.suggestedFilename()).toBe('futurelab-backup-2027-01-15.json')
  await expect(explanation(page).getByRole('status')).toHaveText(
    'Backup file made: futurelab-backup-2027-01-15.json. Check that it is where you keep your files.',
  )
  await expect(explanation(page)).toBeVisible()
  expect(await stored(page)).toEqual(before)
  expect(await answered(page)).toBe(false)
})

test('keeps the choices within reach at 320px with large text', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openUnexplained(page, context)
  await expect(button(page, 'Keep this plan')).toBeFocused()
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  await page.evaluate(() => document.fonts.ready)

  for (const name of ['Keep this plan', 'Start over', 'Save a full backup first']) {
    await button(page, name).scrollIntoViewIfNeeded()
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  // The facts scroll, and no line of them runs past the screen.
  for (const fact of await explanation(page).getByRole('listitem').all()) {
    const { x, width } = (await fact.boundingBox())!
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(320)
  }
  const facts = explanation(page).getByRole('region', { name: TITLE, exact: true })
  expect(await facts.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
  await facts.evaluate((element) => (element.scrollTop = element.scrollHeight))
  await expect(explanation(page).getByText(QUESTION, { exact: true })).toBeInViewport()
})
