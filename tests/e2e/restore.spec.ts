import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { BACKUP_LIMIT_BYTES, encodeBackup, readBackup, type Backup } from '../../src/domain/backup'
import type { PlanDoc } from '../../src/domain/plan'
import type { PlanVersion } from '../../src/domain/planVersion'
import {
  closeWithDraft,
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

const TITLE = 'Restore a backup'
const BEFORE_TAX = 'Results are before tax. Taxes will make them look worse.'
const KEPT = 'Your current plan is kept under Earlier versions.'
const JOINED = 'Earlier versions in the file join the ones here. The newest 10 are kept.'
const NO_VERSIONS = 'This file has no earlier versions. Yours stay.'
const MATCHES = 'This backup matches what is on this device.'
const OLDER = 'This backup is from an older version of FutureLab. It is updated as it is restored.'
const NOT_KEPT = 'What you typed in the first questions is not kept.'
const RESTORED = 'Backup restored. Your previous plan is kept under Earlier versions.'
const CREATED_ELSEWHERE = 'A plan was created in another tab'
const HELD_HERE = 'Save or discard your changes first.'
const HELD_ELSEWHERE = 'Another FutureLab tab has unsaved changes. Save them there first.'
const CONFLICT = 'Your plan changed in another tab. Check the preview again.'
const NOT_RESTORED = 'Not restored. Your data is unchanged. Free up device storage, then try again.'
const READ_ONLY = 'Update FutureLab to restore.'
/** The plan of the answers, with $48,000 of cash instead of $24,000. */
const RICHER_RESULT = 'Money runs short in October 2030 (age 70), $290,000 in total.'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const dialog = (page: Page) => page.getByRole('dialog', { name: TITLE, exact: true })
const column = (page: Page, name: string) => dialog(page).getByRole('region', { name, exact: true })
const device = (page: Page) => column(page, 'On this device now')
const incoming = (page: Page) => column(page, 'In the backup')
/** One figure of a column: its label and value together. */
const figure = (side: ReturnType<typeof column>, label: string) =>
  side.locator('dl > div').filter({ has: side.page().getByText(label, { exact: true }) })

/** The plan of the answers with other cash, so that the two plans can be told apart. */
function richer(cents = 4_800_000): PlanDoc {
  const plan = savedPlan()
  return { ...plan, accounts: [{ ...plan.accounts[0]!, openingCents: cents }, ...plan.accounts.slice(1)] }
}

const version = (day: number, cents = 1_000_000): PlanVersion => ({
  savedAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  reason: 'restart',
  plan: richer(cents),
})

function backupFile({
  kind = 'full',
  plans = [richer()],
  versions = [],
  settings = { theme: 'system', dollarMode: 'today' },
}: Partial<Pick<Backup, 'kind' | 'plans' | 'versions'> & { settings: NonNullable<Backup['settings']> }> = {}) {
  return encodeBackup({
    kind,
    plans,
    versions,
    settings,
    exportedAt: '2027-01-10T12:00:00.000Z',
    appVersion: '0.2.3',
    engineVersion: 2,
  })
}

async function open(page: Page, record: object | null = savedPlan(), versions: object[] = []) {
  if (record) {
    const other = await otherTab(page.context())
    await writePlan(other, record, CURRENT_DATABASE)
    await writeVersions(other, versions)
    await other.close()
  }
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(record ? sentence(page, RESULT) : page.getByLabel('Birth month')).toBeVisible()
}

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })

/** Gives a file to the picker that "Restore a backup file" opens. */
async function pick(page: Page, content: string | Buffer, trigger = () => button(page, 'Restore a backup file')) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), trigger().click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })
}

/** A dialog that is still fading has focus guards, which carry the name of the button that opened it. */
const noDialog = (page: Page) =>
  expect(page.locator('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')).toHaveCount(0)

async function pickFromSettings(page: Page, content: string | Buffer) {
  await noDialog(page)
  await button(page, 'Settings').click()
  await pick(page, content)
  await expect(dialog(page)).toBeVisible()
  await expect(settings(page)).toHaveCount(0)
}

/** Everything stored, without the numbers storage gives the versions. */
async function everything(page: Page) {
  const versions = (await storedVersions(page)) as (PlanVersion & { seq: number })[]
  return {
    plans: JSON.parse(await storedRecords(page)) as PlanDoc[],
    versions: versions.map(({ savedAt, reason, plan }) => ({ savedAt, reason, plan })),
  }
}

const content = (plan: PlanDoc) => ({ ...plan, revision: 0, changedAt: null })

/** It grows into place, so measuring waits for the end of that. */
const grown = (page: Page) =>
  dialog(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))

test('restores a saved backup after everything was deleted, from the starter form', async ({ page }) => {
  // A device that shares no files, so that a touch screen downloads too.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => false })
  })
  await open(page, savedPlan(), [version(1), version(2, 2_000_000)])
  await button(page, 'Settings').click()
  await button(page, 'Dark').click()
  await button(page, 'Close').click()
  await button(page, 'Future dollars').click()
  const verdict = page.locator('[aria-atomic="true"]')
  const firstRow = page.getByRole('row').nth(1)
  const said = await verdict.innerText()
  const row = await firstRow.innerText()
  const before = await everything(page)

  await button(page, 'Settings').click()
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save a full backup').click()])
  const file = await readFile(await download.path(), 'utf8')
  expect(readBackup(file).ok).toBe(true)
  await button(page, 'Delete all FutureLab data').click()
  await button(page, 'Delete all data').click()
  await expect(page.getByLabel('Birth month')).toBeVisible()
  // Settings is hidden to the accessibility tree while the question is over it, so the dialogs themselves are counted.
  await noDialog(page)
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark')

  await pick(page, file)

  await expect(dialog(page)).toBeVisible()
  await expect(device(page)).toHaveCount(0)
  await expect(sentence(page, KEPT)).toHaveCount(0)
  await expect(button(page, 'Keep what I have')).toBeFocused()
  await button(page, 'Restore this backup').click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(sentence(page, 'Backup restored.')).toBeVisible()
  await expect(button(page, 'Undo restore')).toHaveCount(0)
  await expect(verdict).toHaveText(said, { useInnerText: true })
  expect(await firstRow.innerText()).toBe(row)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // The verdict has focus.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.querySelector('[aria-atomic]'))).toBe(true)
  const after = await everything(page)
  expect(after.plans.map(content)).toEqual(before.plans.map(content))
  expect(after.versions).toEqual(before.versions)

  await button(page, 'Dismiss').click()
  await expect(sentence(page, 'Backup restored.')).toHaveCount(0)
})

test('shows both sides, and replaces nothing until the replacing button is pressed', async ({ page }) => {
  await open(page)
  const before = await everything(page)
  const file = backupFile({ versions: [version(1)] })

  await pickFromSettings(page, file)

  await expect(sentence(page, BEFORE_TAX)).toBeVisible()
  await expect(figure(device(page), 'Last changed')).toContainText('Not recorded')
  await expect(figure(incoming(page), 'Backup made')).toContainText('January 10, 2027')
  await expect(figure(device(page), 'Account balances')).toContainText('$24,000')
  await expect(figure(incoming(page), 'Account balances')).toContainText('$48,000Different')
  await expect(figure(incoming(page), 'Net worth at the start')).toContainText('$48,000Different')
  await expect(figure(incoming(page), 'Yearly spending')).toContainText('$12,000')
  await expect(figure(incoming(page), 'Yearly spending')).not.toContainText('Different')
  await expect(figure(device(page), 'Earlier versions')).toContainText('0')
  await expect(figure(incoming(page), 'Earlier versions')).toContainText('1')
  await expect(figure(device(page), 'Result')).toContainText(RESULT)
  await expect(figure(incoming(page), 'Result')).toContainText(RICHER_RESULT)
  await expect(sentence(page, KEPT)).toBeVisible()
  await expect(sentence(page, JOINED)).toBeVisible()
  await expect(sentence(page, MATCHES)).toHaveCount(0)
  await expect(button(page, 'Keep what I have')).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Settings')).toBeFocused()

  await pickFromSettings(page, file)
  await expect(button(page, 'Keep what I have')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  expect(await everything(page)).toEqual(before)

  await pickFromSettings(page, file)
  await button(page, 'Replace with the backup').click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: RESTORED })).toHaveText(RESTORED)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.querySelector('[aria-atomic]'))).toBe(true)
  const restored = await everything(page)
  expect(restored.plans.map(content)).toEqual([content(richer())])
  // The copy of the replaced plan is written ahead of what the file brings.
  expect(restored.versions.map(({ reason }) => reason)).toEqual(['restore', 'restart'])

  await button(page, 'Undo restore').click()

  await expect(sentence(page, RESULT)).toBeVisible()
  await expect(sentence(page, RESTORED)).toHaveCount(0)
  const undone = await everything(page)
  expect(undone.plans.map(content)).toEqual(before.plans.map(content))
  // What came from the file stays.
  expect(undone.versions.map(({ reason }) => reason)).toEqual(['restore', 'restart', 'recovery'])
  expect(undone.versions[1]).toEqual(version(1))
})

test('puts back the theme and the kind of dollars with the plan', async ({ page }) => {
  await open(page)
  await pickFromSettings(page, backupFile({ settings: { theme: 'dark', dollarMode: 'future' } }))
  await button(page, 'Replace with the backup').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const mode = () => page.evaluate(() => localStorage.getItem('futurelab.dollarMode'))
  await expect.poll(mode).toBe('future')

  await button(page, 'Undo restore').click()

  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark')
  await expect.poll(mode).toBe('today')
})

test('does not undo over a plan that changed since', async ({ page }) => {
  await open(page)
  await pickFromSettings(page, backupFile())
  await button(page, 'Replace with the backup').click()
  await noDialog(page)
  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
  await showSide(page, 'Plan')
  await page.getByLabel('Inflation per year', { exact: true }).fill('4')
  await page.getByLabel('Inflation per year', { exact: true }).press('Enter')
  await expect.poll(() => storedRecords(page)).toContain('"inflation":{"value":0.04')
  const before = await everything(page)

  await button(page, 'Undo restore').click()

  await expect(sentence(page, 'Your plan changed since. Recover it from Earlier versions in Settings.')).toBeVisible()
  await expect(button(page, 'Undo restore')).toHaveCount(0)
  expect(await everything(page)).toEqual(before)
})

test('leaves out what a single-plan file does not hold', async ({ page }) => {
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Dark').click()
  await button(page, 'Close').click()

  await pickFromSettings(page, backupFile({ kind: 'plan' }))

  await expect(sentence(page, NO_VERSIONS)).toBeVisible()
  await expect(sentence(page, JOINED)).toHaveCount(0)
  await button(page, 'Replace with the backup').click()
  await noDialog(page)
  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
  // A single-plan file changes no setting.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('says that a backup matches, is older, and how many versions will be dropped', async ({ page }) => {
  await open(
    page,
    savedPlan(),
    [1, 2, 3, 4, 5, 6].map((day) => version(day)),
  )

  await pickFromSettings(page, backupFile({ plans: [savedPlan()] }))
  await expect(sentence(page, MATCHES)).toBeVisible()
  await expect(dialog(page).getByText('Different', { exact: true })).toHaveCount(2)
  await button(page, 'Keep what I have').click()

  const older = JSON.parse(backupFile({ versions: [11, 12, 13, 14, 15, 16, 17].map((day) => version(day)) }))
  older.plans = [JSON.parse(await readFile('tests/fixtures/plan-format-1.json', 'utf8'))]
  await pickFromSettings(page, JSON.stringify(older))
  await expect(sentence(page, OLDER)).toBeVisible()
  await expect(sentence(page, '4 older versions will be dropped.')).toBeVisible()
  await expect(sentence(page, MATCHES)).toHaveCount(0)
})

test('asks which plan of several, with none chosen', async ({ page }) => {
  await open(page)
  const second = { ...richer(9_600_000), id: 'second' }

  await pickFromSettings(page, backupFile({ plans: [richer(), second] }))

  const choices = dialog(page).getByRole('radiogroup', { name: 'Choose the plan to restore' })
  await expect(choices.getByRole('radio')).toHaveCount(2)
  await expect(choices.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(incoming(page)).toHaveCount(0)
  await expect(button(page, 'Replace with the backup')).toHaveCount(0)

  await choices.getByRole('radio', { name: 'Plan 2: starts January 2027, net worth $96,000' }).click()

  await expect(figure(incoming(page), 'Account balances')).toContainText('$96,000')
  await button(page, 'Replace with the backup').click()
  await noDialog(page)
  await expect(dialog(page)).toHaveCount(0)
  expect((await everything(page)).plans.map(({ id }) => id)).toEqual(['second'])
})

test('restores from a filled starter form, which it says is not kept', async ({ page }) => {
  await open(page, null)
  await answer(page, ANSWERS)

  await pick(page, backupFile())

  await expect(sentence(page, NOT_KEPT)).toBeVisible()
  await button(page, 'Restore this backup').click()
  await noDialog(page)

  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
  await expect(sentence(page, CREATED_ELSEWHERE)).toHaveCount(0)
  await expect(button(page, 'Show my projection')).toHaveCount(0)
})

test('returns to the button on the starter form when the backup is not taken', async ({ page }) => {
  await open(page, null)

  await pick(page, backupFile())
  await expect(button(page, 'Keep what I have')).toBeFocused()
  await page.keyboard.press('Escape')

  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Restore a backup file')).toBeFocused()
  expect(await storedRecords(page)).toBe('[]')
})

test('renders the page through a replacement while a form is open', async ({ page }) => {
  await open(page)
  await showSide(page, 'Plan')
  await button(page, 'Add account').click()
  await expect(page.getByRole('form')).toHaveCount(1)

  await pickFromSettings(page, backupFile())
  await button(page, 'Replace with the backup').click()
  await noDialog(page)

  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
  await expect(page.getByRole('form')).toHaveCount(0)
  await showSide(page, 'Plan')
  await expect(button(page, 'Add account')).toBeEnabled()
  expect((await everything(page)).plans.map(content)).toEqual([content(richer())])
})

for (const [name, record] of [
  ['two columns', savedPlan()],
  ['one column', null],
] as const) {
  test(`passes the screen check with ${name}, also at 320px`, async ({ page }) => {
    await open(page, record)
    await (record ? pickFromSettings(page, backupFile({ versions: [version(1)] })) : pick(page, backupFile()))
    await expect(incoming(page)).toBeVisible()
    await grown(page)
    await checkScreen(page)

    await page.setViewportSize({ width: 320, height: 640 })
    await checkScreen(page)
    for (const action of ['Keep what I have', record ? 'Replace with the backup' : 'Restore this backup']) {
      await button(page, action).scrollIntoViewIfNeeded()
      await expect(button(page, action)).toBeInViewport()
    }
  })
}

/** A file of exactly that many bytes, holding the backup and then spaces. */
function sized(bytes: number) {
  const file = Buffer.alloc(bytes, ' ')
  file.write(backupFile())
  return file
}

/** Counts how often the app reads a file as text, or makes every read fail. */
const watchReads = (page: Page, fail = false) =>
  page.evaluate((fail) => {
    const read = Blob.prototype.text
    Object.assign(window, { reads: 0 })
    Blob.prototype.text = function () {
      Object.assign(window, { reads: (window as unknown as { reads: number }).reads + 1 })
      return fail ? Promise.reject(new DOMException('', 'NotReadableError')) : read.call(this)
    }
  }, fail)

const reads = (page: Page) => page.evaluate(() => (window as unknown as { reads: number }).reads)

const refusal = (page: Page) => dialog(page).getByRole('alert')

const REFUSED = [
  [
    'a file that is not a backup',
    () => 'month,balance\n2027-01,24000\n',
    'This is not a FutureLab backup',
    "Choose a file saved with FutureLab's backup buttons. Nothing was changed.",
  ],
  [
    'a backup that is cut off',
    () => backupFile().slice(0, 200),
    'This backup is damaged',
    "It is incomplete or was changed, so it can't be restored. Nothing was changed. Try an older backup.",
  ],
  [
    'a backup from a newer version',
    () => backupFile().replace('"formatVersion": 1', '"formatVersion": 2'),
    'This backup is from a newer version',
    'Update FutureLab, then restore it. Nothing was changed.',
  ],
  ['a backup without a plan', () => backupFile({ plans: [] }), 'This backup holds no plan', 'Nothing was changed.'],
] as const

for (const [name, file, heading, body] of REFUSED) {
  test(`refuses ${name} and changes nothing`, async ({ page }) => {
    await open(page, savedPlan(), [version(1)])
    const before = await everything(page)

    await pickFromSettings(page, file())

    await expect(refusal(page).getByRole('heading', { level: 3, name: heading, exact: true })).toBeVisible()
    await expect(refusal(page)).toContainText(body)
    await expect(button(page, 'Choose another file')).toBeVisible()
    await expect(button(page, 'Close restore')).toBeFocused()
    await expect(button(page, 'Update now')).toHaveCount(0)
    await expect(incoming(page)).toHaveCount(0)
    await grown(page)
    await checkScreen(page)

    await button(page, 'Close restore').click()

    await noDialog(page)
    await expect(button(page, 'Settings')).toBeFocused()
    expect(await everything(page)).toEqual(before)
  })
}

test('reads a file of exactly the limit, and refuses one byte more without reading it', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const before = await everything(page)
  await watchReads(page)

  await pickFromSettings(page, sized(BACKUP_LIMIT_BYTES + 1))

  await expect(refusal(page).getByRole('heading', { name: 'This file is too large', exact: true })).toBeVisible()
  await expect(refusal(page)).toContainText(
    'A FutureLab backup is under 10 MB, so this file was not read. Nothing was changed.',
  )
  expect(await reads(page)).toBe(0)

  await pick(page, sized(BACKUP_LIMIT_BYTES), () => button(page, 'Choose another file'))

  await expect(figure(incoming(page), 'Account balances')).toContainText('$48,000')
  await expect(refusal(page)).toHaveCount(0)
  await expect(button(page, 'Keep what I have')).toBeFocused()
  expect(await reads(page)).toBe(1)
  expect(await everything(page)).toEqual(before)
})

test('says that a file could not be read, and changes nothing', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const before = await everything(page)
  await watchReads(page, true)

  await pickFromSettings(page, backupFile())

  await expect(refusal(page).getByRole('heading', { name: "The file couldn't be read", exact: true })).toBeVisible()
  await expect(refusal(page)).toContainText('Choose it again. Nothing was changed.')
  expect(await everything(page)).toEqual(before)
})

test('changes nothing when storage is full, and restores on a second try', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const before = await everything(page)
  await pickFromSettings(
    page,
    backupFile({ versions: [version(3)], settings: { theme: 'dark', dollarMode: 'future' } }),
  )
  await expect(incoming(page)).toBeVisible()
  // Only the plan itself does not fit, so the versions written before it have to be taken back.
  await page.evaluate(() => {
    const { add } = IDBObjectStore.prototype
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'plans') throw new DOMException('No room', 'QuotaExceededError')
      return add.apply(this, args)
    }
    Object.assign(window, { makeRoom: () => Object.assign(IDBObjectStore.prototype, { add }) })
  })

  await button(page, 'Replace with the backup').click()

  await expect(refusal(page)).toHaveText(NOT_RESTORED)
  await expect(button(page, 'Replace with the backup')).toBeEnabled()
  await expect(button(page, 'Keep what I have')).toBeEnabled()
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark')
  expect(await everything(page)).toEqual(before)

  await page.evaluate(() => (window as unknown as { makeRoom(): void }).makeRoom())
  await button(page, 'Replace with the backup').click()
  await noDialog(page)

  await expect(sentence(page, RESTORED)).toBeVisible()
  expect((await everything(page)).plans.map(content)).toEqual([content(richer())])
})

/** A second tab that runs the app. */
async function secondTab(page: Page) {
  const second = await page.context().newPage()
  await second.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await second.goto('./')
  await expect(sentence(second, RESULT)).toBeVisible()
  await showSide(second, 'Plan')
  return second
}

/** Starts an account in the plan and leaves it unsaved. */
async function typeAnAccount(page: Page) {
  await button(page, 'Add account').click()
  await page.getByRole('form').getByLabel('Name').fill('Spare')
}

test('shows a change another tab saves during the preview, and keeps it', async ({ page }) => {
  await open(page)
  const second = await secondTab(page)
  await pickFromSettings(page, backupFile())
  const result = await figure(device(page), 'Result').innerText()
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)

  await second.getByLabel('Inflation per year', { exact: true }).fill('10')
  await second.getByLabel('Inflation per year', { exact: true }).blur()

  await expect(figure(device(page), 'Result')).not.toHaveText(result, { useInnerText: true })
  await expect(dialog(page).getByRole('alert')).toHaveText(CONFLICT)
  expect((await everything(page)).plans[0]!.assumptions.inflation.value).not.toBe(
    savedPlan().assumptions.inflation.value,
  )

  await button(page, 'Replace with the backup').click()
  await noDialog(page)

  const after = await everything(page)
  expect(after.plans.map(content)).toEqual([content(richer())])
  expect(after.versions).toHaveLength(1)
  expect(after.versions[0]!.plan.assumptions.inflation.value).not.toBe(savedPlan().assumptions.inflation.value)
})

test('asks for a new press when the plan changed without saying so', async ({ page }) => {
  await open(page)
  await pickFromSettings(page, backupFile())
  await expect(figure(device(page), 'Account balances')).toContainText('$24,000')
  // A write that goes past the app's database library tells nobody.
  const other = await otherTab(page.context())
  await writePlan(other, { ...richer(7_200_000), revision: savedPlan().revision + 1 }, CURRENT_DATABASE)

  await button(page, 'Replace with the backup').click()

  await expect(dialog(page).getByRole('alert')).toHaveText(CONFLICT)
  await expect(figure(device(page), 'Account balances')).toContainText('$72,000')
  expect((await everything(page)).plans.map(content)).toEqual([content(richer(7_200_000))])

  await button(page, 'Replace with the backup').click()
  await noDialog(page)

  const after = await everything(page)
  expect(after.plans.map(content)).toEqual([content(richer())])
  expect(after.versions.map(({ plan }) => content(plan))).toEqual([content(richer(7_200_000))])
})

test('replaces nothing over a plan that a newer version has saved meanwhile', async ({ page }) => {
  await open(page)
  await pickFromSettings(page, backupFile())
  await expect(incoming(page)).toBeVisible()
  const other = await otherTab(page.context())
  await writePlan(other, { ...savedPlan(), schemaVersion: NEWER_FORMAT }, CURRENT_DATABASE)
  const before = await storedRecords(page)

  await button(page, 'Replace with the backup').click()

  await expect(dialog(page).getByRole('alert')).toHaveText(READ_ONLY)
  expect(await storedRecords(page)).toBe(before)
})

test('holds back before the picker while something here is unsaved, and goes to it', async ({ page }) => {
  await open(page)
  await showSide(page, 'Plan')
  await typeAnAccount(page)
  let choosers = 0
  page.on('filechooser', () => choosers++)

  await button(page, 'Settings').click()
  await button(page, 'Restore a backup file').click()

  await expect(settings(page).getByRole('alert').filter({ hasText: HELD_HERE })).toBeVisible()
  expect(choosers).toBe(0)

  await button(page, 'Go to the change').click()

  await noDialog(page)
  await expect(page.getByRole('form').locator(':focus')).toHaveCount(1)
  await expect(page.getByRole('form').getByLabel('Name')).toHaveValue('Spare')
})

test('holds back while another tab has unsaved changes, also when they start later', async ({ page }) => {
  await open(page, savedPlan(), [version(1)])
  const second = await secondTab(page)
  const before = await everything(page)
  await button(page, 'Settings').click()

  // Typing starts there after the picker has opened here.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await typeAnAccount(second)
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backupFile()) })

  await expect(settings(page).getByRole('alert').filter({ hasText: HELD_ELSEWHERE })).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)

  // And with it unsaved, the press itself says so.
  await page.keyboard.press('Escape')
  await noDialog(page)
  await button(page, 'Settings').click()
  await expect(settings(page).getByRole('alert').filter({ hasText: HELD_ELSEWHERE })).toHaveCount(0)
  await button(page, 'Restore a backup file').click()
  await expect(settings(page).getByRole('alert').filter({ hasText: HELD_ELSEWHERE })).toBeVisible()
  expect(await everything(page)).toEqual(before)
})

test('checks for unsaved changes again when the replacing button is pressed', async ({ page }) => {
  await open(page)
  const second = await secondTab(page)
  const before = await everything(page)
  await pickFromSettings(page, backupFile())
  await expect(incoming(page)).toBeVisible()
  await typeAnAccount(second)

  await button(page, 'Replace with the backup').click()

  await expect(dialog(page).getByRole('alert')).toHaveText(HELD_ELSEWHERE)
  await expect(button(page, 'Go to the change')).toHaveCount(0)
  expect(await everything(page)).toEqual(before)

  await closeWithDraft(second, page)
  await button(page, 'Replace with the backup').click()
  await noDialog(page)
  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
})

test('goes to something typed here behind the preview, instead of replacing over it', async ({ page }) => {
  await open(page)
  await showSide(page, 'Plan')
  await button(page, 'Add account').click()
  await pickFromSettings(page, backupFile())
  await expect(incoming(page)).toBeVisible()
  const before = await everything(page)
  // No person can reach the form while the dialog is open, so it is filled from outside.
  await page.locator('form').getByLabel('Name').fill('Spare')

  await button(page, 'Replace with the backup').click()

  await expect(dialog(page).getByRole('alert')).toHaveText(HELD_HERE)
  expect(await everything(page)).toEqual(before)

  await button(page, 'Go to the change').click()

  await noDialog(page)
  await expect(page.getByRole('form').locator(':focus')).toHaveCount(1)
  await expect(page.getByRole('form').getByLabel('Name')).toHaveValue('Spare')
})

/** Holds back one answer of the browser, so that the state which waits for it stays on screen. */
const hold = (page: Page, call: 'read' | 'locks') =>
  page.evaluate((call) => {
    const [owner, name] = call === 'read' ? [Blob.prototype, 'text'] : [LockManager.prototype, 'query']
    const methods = owner as unknown as Record<string, (this: unknown) => Promise<unknown>>
    const real = methods[name]!
    methods[name] = function () {
      return new Promise((resolve) => Object.assign(window, { release: () => resolve(real.call(this)) }))
    }
  }, call)

/** Lets the held answer through, once the app has asked for it. A release before that would hold it for good. */
async function release(page: Page) {
  await expect.poll(() => page.evaluate(() => 'release' in window)).toBe(true)
  await page.evaluate(() => {
    const held = window as unknown as { release?(): void }
    held.release!()
    delete held.release
  })
}

test('says that it is checking and then restoring, and cannot be left while restoring', async ({ page }) => {
  await open(page)
  await hold(page, 'read')
  await pickFromSettings(page, backupFile())

  await expect(dialog(page).getByRole('status')).toHaveText('Checking the file…')
  await expect(button(page, 'Close restore')).toBeEnabled()
  await release(page)
  await expect(incoming(page)).toBeVisible()

  await hold(page, 'locks')
  await button(page, 'Replace with the backup').click()

  await expect(button(page, 'Restoring…')).toBeDisabled()
  await expect(button(page, 'Keep what I have')).toBeDisabled()
  await expect(button(page, 'Close')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()

  await release(page)
  await noDialog(page)
  await expect(sentence(page, RICHER_RESULT)).toBeVisible()
})
