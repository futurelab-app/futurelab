import type { Page } from '@playwright/test'
import type { Expense, PlanDoc } from '../../src/domain/plan'
import type { PlanVersion } from '../../src/domain/planVersion'
import { closeWithDraft, CURRENT_DATABASE, otherTab, storedRecords, storedVersions, writePlan } from './database'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'

const TITLE = 'Update balances to January 2028'
const REVIEW = 'Check the new amounts'
const RESTART = 'Restart the plan from January 2028'
const DONE = 'Plan restarted from January 2028. The earlier version is kept.'
const THIS_MONTH = 'Your plan starts this month. Change balances under Accounts, Property and Loans.'
const HELD_HERE = 'Save or discard your changes first.'
const HELD_ELSEWHERE = 'Another FutureLab tab has unsaved changes. Save them there first.'
const CONFLICT = 'This plan changed in another tab. Your entries are still here.'
const NOT_SAVED = 'Not saved. Your plan is unchanged. Free up device storage, then try again.'
const PAID_OFF = 'Paid off. No more payments are counted.'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const dialog = (page: Page) => page.locator('[data-slot="dialog-content"]')
const confirm = (page: Page) => page.getByRole('alertdialog', { name: 'Discard your changes?', exact: true })
const field = (page: Page, name: string) => dialog(page).getByRole('textbox', { name, exact: true })
const item = (page: Page, name: string) => dialog(page).getByRole('group', { name, exact: true })
const group = (page: Page, name: string) => dialog(page).getByRole('region', { name, exact: true })
const lines = (page: Page, name: string) => group(page, name).getByRole('listitem')

/** A dialog that is still fading has focus guards, which carry the name of the button that opened it. */
const noDialog = (page: Page) =>
  expect(page.locator('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')).toHaveCount(0)

/** The plan of every kind of money, with amounts that a restart treats differently. */
function plan(): PlanDoc {
  const base = fullFinances()
  const expense = (id: string, name: string, more: Partial<Expense>): Expense => ({
    ...base.expenses[0]!,
    id,
    name,
    frequency: 'monthly',
    ...more,
  })

  return {
    ...base,
    assumptions: { ...base.assumptions, inflation: { value: 0.03, source: 'entered' } },
    expenses: [
      ...base.expenses,
      expense('rent', 'Rent', { category: 'Housing', amountCents: 200_000 }),
      expense('car', 'Car', {
        amountCents: 30_000,
        growth: { kind: 'custom', rate: 0.02 },
        start: { at: 'month', month: '2027-03' },
      }),
      expense('wedding', 'Wedding', {
        amountCents: 500_000,
        frequency: 'once',
        start: { at: 'month', month: '2027-06' },
      }),
    ],
  }
}

/** Opens a stored plan in `month`, a year after its start unless said otherwise. */
async function open(page: Page, record: PlanDoc = plan(), month = '2028-01') {
  await page.clock.setFixedTime(new Date(`${month}-15T12:00:00`))
  await openStored(page, page.context(), record)
  await expect(button(page, 'Settings')).toBeVisible()
  await showSide(page, 'Plan')
}

async function openDialog(page: Page) {
  await button(page, 'Update balances').click()
  await expect(dialog(page)).toBeVisible()
}

const VALUES: [string, string][] = [
  ['Cash', '12,000'],
  ['Brokerage', '33,000'],
  ['Home', '410,000'],
  ['Mortgage', '288,000'],
]

async function fillBalances(page: Page, values = VALUES) {
  for (const [name, value] of values) await field(page, name).fill(value)
  await item(page, 'Work plan').getByRole('button', { name: 'Same as before', exact: true }).click()
}

async function review(page: Page) {
  await button(page, 'Review changes').click()
  await expect(dialog(page).getByRole('heading', { name: REVIEW, exact: true })).toBeFocused()
}

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as PlanDoc[])[0]!
const versions = async (page: Page) => (await storedVersions(page)) as PlanVersion[]

/** Everything stored, so that any change at all shows. */
const everything = async (page: Page) => [await storedRecords(page), await storedVersions(page)]

/** A second tab that runs the app. */
async function secondTab(page: Page) {
  const second = await page.context().newPage()
  await second.clock.setFixedTime(new Date('2028-01-15T12:00:00'))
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

/** Saves the plan with one more account, past the app's database library, so that no tab is told. */
async function addAccountElsewhere(page: Page) {
  const stored = await storedPlan(page)
  const changed = {
    ...stored,
    revision: stored.revision + 1,
    accounts: [...stored.accounts, { ...stored.accounts[1]!, id: 'spare', name: 'Spare', openingCents: 700_000 }],
  }
  const other = await otherTab(page.context())
  await writePlan(other, changed, CURRENT_DATABASE)
  await other.close()
}

test('asks for every value, shows what changes and restarts from this month', async ({ page }) => {
  await open(page)
  await openDialog(page)

  await expect(dialog(page).getByRole('heading', { name: TITLE, exact: true })).toBeVisible()
  await expect(sentence(page, 'Enter what each one is worth today. The plan will then start this month.')).toBeVisible()
  await expect(field(page, 'Cash')).toBeFocused()
  await expect(field(page, 'Cash')).toHaveValue('')
  await expect(item(page, 'Cash')).toContainText('Was $10,000 in January 2027.')
  await expect(item(page, 'Mortgage')).toContainText('Was $300,000 in January 2027.')
  await expect(item(page, 'Mortgage').getByRole('textbox', { name: 'Monthly payment' })).toHaveValue('1,900')
  await checkScreen(page)

  await fillBalances(page)
  await expect(field(page, 'Work plan')).toHaveValue('50,000')
  const before = await everything(page)
  await review(page)

  await expect(
    sentence(
      page,
      "Today's dollars now mean January 2028 dollars, so figures shown that way change for that reason alone.",
    ),
  ).toBeVisible()
  await expect(lines(page, 'Raised to keep their meaning')).toContainText([
    'Salary: $90,000 to $92,700 a year',
    'Living expenses: $40,000 to $41,200 a year',
    'Rent: $2,000 to $2,060 a month',
    'Amount to keep in cash: $10,000 to $10,300',
  ])
  await expect(lines(page, 'Raised to keep their meaning')).toHaveCount(4)
  await expect(lines(page, 'Raised to keep their meaning').filter({ hasText: 'Rent' })).toContainText(
    'Raised 3% for inflation since January 2027.',
  )
  await expect(lines(page, 'Raised to keep their meaning').filter({ hasText: 'keep in cash' })).toContainText('Default')
  await expect(lines(page, 'Not changed')).toContainText(['Car: $300 a month', 'Payment on Mortgage: $1,900 a month'])
  await expect(lines(page, 'Already past, no longer counted')).toContainText(['Wedding: $5,000 one time'])
  await expect(sentence(page, 'You can change any amount afterwards.')).toBeVisible()
  await checkScreen(page)
  // Looking at the changes writes nothing.
  expect(await everything(page)).toEqual(before)

  await button(page, 'Back to balances').click()
  await expect(field(page, 'Cash')).toHaveValue('12,000')
  await expect(field(page, 'Mortgage')).toHaveValue('288,000')
  await review(page)
  await button(page, RESTART).click()
  await noDialog(page)

  await expect(sentence(page, DONE)).toBeVisible()
  await expect(button(page, 'Undo')).toBeVisible()
  await expect(page.locator(':focus')).toContainText(/money/i)

  const after = await storedPlan(page)
  expect(after.startMonth).toBe('2028-01')
  expect(after.accounts).toMatchObject([
    { openingCents: 1_200_000, balanceMonth: '2028-01' },
    { openingCents: 3_300_000, balanceMonth: '2028-01' },
    { openingCents: 5_000_000, balanceMonth: '2028-01' },
  ])
  expect(after.properties).toMatchObject([{ valueCents: 41_000_000, balanceMonth: '2028-01' }])
  expect(after.loans).toMatchObject([{ balanceCents: 28_800_000, paymentCents: 190_000, balanceMonth: '2028-01' }])
  expect(after.expenses.find(({ id }) => id === 'rent')!.amountCents).toBe(206_000)

  const kept = await versions(page)
  expect(kept).toHaveLength(1)
  expect(kept[0]!.reason).toBe('restart')
  expect(kept[0]!.plan.startMonth).toBe('2027-01')

  await showSide(page, 'Plan')
  await expect(sentence(page, 'Plan starts January 2028. Balances are as of the start of that month.')).toBeVisible()
  await expect(button(page, 'Update balances')).toBeDisabled()
  await expect(sentence(page, THIS_MONTH)).toBeVisible()

  // Its chosen start is now before the plan's, and the item can still be changed.
  await button(page, 'Edit Car').click()
  await page.getByRole('form').getByRole('textbox', { name: 'Amount', exact: true }).fill('350')
  await button(page, 'Save expense').click()
  await expect(page.getByRole('form')).toHaveCount(0)
  expect((await storedPlan(page)).expenses.find(({ id }) => id === 'car')).toMatchObject({
    amountCents: 35_000,
    start: { at: 'month', month: '2027-03' },
  })
})

test('brings the earlier plan back with Undo', async ({ page }) => {
  await open(page)
  await openDialog(page)
  await fillBalances(page)
  await review(page)
  await button(page, RESTART).click()
  await noDialog(page)

  await button(page, 'Undo').click()
  await expect(sentence(page, DONE)).toHaveCount(0)

  const back = await storedPlan(page)
  expect(back.startMonth).toBe('2027-01')
  expect(back.expenses.map(({ amountCents }) => amountCents)).toEqual(plan().expenses.map((each) => each.amountCents))
  await showSide(page, 'Plan')
  await expect(sentence(page, 'Plan starts January 2027. Balances are as of the start of that month.')).toBeVisible()
  await expect(button(page, 'Update balances')).toBeEnabled()
})

test('refuses blank values and a payment that is too small, and counts no payment on a paid off debt', async ({
  page,
}) => {
  await open(page)
  await openDialog(page)
  await fillBalances(page, [
    ['Cash', '12,000'],
    ['Mortgage', '288,000'],
  ])

  await button(page, 'Review changes').click()

  await expect(field(page, 'Brokerage')).toBeFocused()
  await expect(dialog(page).locator('[aria-live="polite"]')).toHaveText('2 values are missing.')
  await expect(item(page, 'Brokerage')).toContainText("Enter today's value for Brokerage.")
  await expect(item(page, 'Home')).toContainText("Enter today's value for Home.")

  await field(page, 'Brokerage').fill('33,000')
  await field(page, 'Home').fill('410,000')
  const payment = item(page, 'Mortgage').getByRole('textbox', { name: 'Monthly payment' })
  await payment.fill('1,000')
  await button(page, 'Review changes').click()

  await expect(payment).toBeFocused()
  await expect(item(page, 'Mortgage')).toContainText(
    'This payment does not cover the interest of about $1,560 a month, so the debt would never be paid off. Enter a higher payment.',
  )

  await field(page, 'Mortgage').fill('0')
  await expect(sentence(page, PAID_OFF)).toBeVisible()
  await expect(payment).toHaveCount(0)
  await review(page)

  await expect(lines(page, 'Already past, no longer counted').filter({ hasText: 'Mortgage' })).toHaveText(
    'Payment on Mortgage: $1,900 a month',
  )
})

test('asks before discarding what was typed, and never restarts on the way out', async ({ page }) => {
  await open(page)
  const before = await everything(page)

  await openDialog(page)
  await page.keyboard.press('Escape')
  await noDialog(page)
  await expect(button(page, 'Update balances')).toBeFocused()

  await openDialog(page)
  await field(page, 'Cash').fill('12,000')
  await page.keyboard.press('Escape')
  await expect(confirm(page)).toBeVisible()
  await button(page, 'Keep editing').click()
  await expect(field(page, 'Cash')).toHaveValue('12,000')

  await fillBalances(page)
  await review(page)
  await page.keyboard.press('Escape')
  await expect(confirm(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirm(page)).toHaveCount(0)
  await expect(dialog(page).getByRole('heading', { name: REVIEW, exact: true })).toBeVisible()

  await button(page, 'Back to balances').click()
  await button(page, 'Close without updating').click()
  await button(page, 'Discard changes').click()
  await noDialog(page)
  await expect(button(page, 'Update balances')).toBeFocused()

  // The next time starts blank.
  await openDialog(page)
  await expect(field(page, 'Cash')).toHaveValue('')
  expect(await everything(page)).toEqual(before)
})

test('keeps the entries when the plan changed in another tab, and takes the latest', async ({ page }) => {
  await open(page)
  await openDialog(page)
  await fillBalances(page)
  await review(page)
  await addAccountElsewhere(page)
  const before = await everything(page)

  await button(page, RESTART).click()

  await expect(dialog(page).getByRole('alert')).toContainText(CONFLICT)
  await expect(button(page, RESTART)).toBeDisabled()
  expect(await everything(page)).toEqual(before)

  await button(page, 'Review again').click()

  // The new account has no value yet, so it is asked for.
  await expect(field(page, 'Spare')).toBeFocused()
  await expect(dialog(page).locator('[aria-live="polite"]')).toHaveText('1 value is missing.')
  for (const [name, value] of VALUES) await expect(field(page, name)).toHaveValue(value)
  await field(page, 'Spare').fill('8,000')
  await review(page)
  await button(page, RESTART).click()
  await noDialog(page)

  await expect(sentence(page, DONE)).toBeVisible()
  expect((await storedPlan(page)).accounts.map(({ name }) => name)).toEqual(['Cash', 'Brokerage', 'Work plan', 'Spare'])
  expect((await versions(page))[0]!.plan.accounts).toHaveLength(4)
})

test('holds back while another tab has unsaved changes, and keeps the entries', async ({ page }) => {
  await open(page)
  const second = await secondTab(page)
  const before = await everything(page)
  await openDialog(page)
  await fillBalances(page)
  await typeAnAccount(second)

  await button(page, 'Review changes').click()

  await expect(dialog(page).getByRole('alert')).toHaveText(HELD_ELSEWHERE)
  await expect(field(page, 'Cash')).toHaveValue('12,000')

  await closeWithDraft(second, page)
  await review(page)
  const third = await secondTab(page)
  await typeAnAccount(third)
  await button(page, RESTART).click()

  await expect(dialog(page).getByRole('alert')).toHaveText(HELD_ELSEWHERE)
  await expect(button(page, RESTART)).toBeEnabled()
  expect(await everything(page)).toEqual(before)
})

test('leaves the plan and its versions as they were when storage is full', async ({ page }) => {
  await open(page)
  await openDialog(page)
  await fillBalances(page)
  await review(page)
  const before = await everything(page)
  // Only the plan itself does not fit, so the version written before it has to be taken back.
  await page.evaluate(() => {
    const { add, put } = IDBObjectStore.prototype
    const full = (real: typeof add) =>
      function (this: IDBObjectStore, ...args: Parameters<typeof add>) {
        if (this.name === 'plans') throw new DOMException('No room', 'QuotaExceededError')
        return real.apply(this, args)
      }
    Object.assign(IDBObjectStore.prototype, { add: full(add), put: full(put) })
    Object.assign(window, { makeRoom: () => Object.assign(IDBObjectStore.prototype, { add, put }) })
  })

  await button(page, RESTART).click()

  await expect(dialog(page).getByRole('alert')).toHaveText(NOT_SAVED)
  await expect(button(page, RESTART)).toBeEnabled()
  await expect(button(page, 'Back to balances')).toBeEnabled()
  expect(await everything(page)).toEqual(before)

  await page.evaluate(() => (window as unknown as { makeRoom(): void }).makeRoom())
  await button(page, RESTART).click()
  await noDialog(page)
  await expect(sentence(page, DONE)).toBeVisible()
})

test('restarts once for two presses, and cannot be left while restarting', async ({ page }) => {
  await open(page)
  await openDialog(page)
  await fillBalances(page)
  await review(page)
  // The check for unsaved changes elsewhere is held open, so that the restart stays under way.
  await page.evaluate(() => {
    const locks = LockManager.prototype as unknown as { query(this: LockManager): Promise<unknown> }
    const real = locks.query
    locks.query = function () {
      return new Promise((resolve) => Object.assign(window, { release: () => resolve(real.call(this)) }))
    }
  })

  await button(page, RESTART).evaluate((element: HTMLElement) => {
    element.click()
    element.click()
  })

  await expect(button(page, 'Restarting…')).toBeDisabled()
  await expect(button(page, 'Back to balances')).toBeDisabled()
  await expect(button(page, 'Close')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  await expect(confirm(page)).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { release(): void }).release())
  await noDialog(page)

  await expect(sentence(page, DONE)).toBeVisible()
  expect(await versions(page)).toHaveLength(1)
  expect((await storedPlan(page)).startMonth).toBe('2028-01')
})

test('waits for a form left open here', async ({ page }) => {
  await open(page)
  await typeAnAccount(page)

  await button(page, 'Update balances').click()

  await expect(page.getByRole('alert').filter({ hasText: HELD_HERE })).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)

  await page.getByRole('form').getByRole('button', { name: 'Cancel', exact: true }).click()
  await button(page, 'Discard changes').click()
  await noDialog(page)
  await expect(page.getByRole('alert').filter({ hasText: HELD_HERE })).toHaveCount(0)
  await openDialog(page)
})

test('cannot restart a plan that starts this month or later, and says why', async ({ page }) => {
  await open(page, plan(), '2027-01')
  await expect(button(page, 'Update balances')).toBeDisabled()
  await expect(button(page, 'Update balances')).toHaveAccessibleDescription(THIS_MONTH)

  await page.clock.setFixedTime(new Date('2026-11-15T12:00:00'))
  await page.reload()
  await showSide(page, 'Plan')
  await expect(button(page, 'Update balances')).toBeDisabled()
  await expect(button(page, 'Update balances')).toHaveAccessibleDescription(
    'Your plan starts in January 2027. You can update balances after that month.',
  )
})

test('asks for a higher plan-to age when the entered one has been reached', async ({ page }) => {
  const base = plan()
  const name = 'A brokerage account kept for a very long time, with a long name'.slice(0, 60)
  await open(page, {
    ...base,
    members: [{ ...base.members[0]!, retirementAge: 40, endAge: { value: 41, source: 'entered' } }],
    accounts: [{ ...base.accounts[0]!, name }],
    properties: [],
    loans: [],
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await showSide(page, 'Plan')
  await openDialog(page)

  // Only the groups that hold something are shown.
  await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveText(['Accounts'])
  await expect(
    sentence(page, 'You will be 41 when the plan restarts, and the plan ends at age 41. Enter a higher age.'),
  ).toBeVisible()
  await expect(field(page, 'Plan to age')).toBeFocused()
  await field(page, name).fill('12,000')
  await field(page, 'Plan to age').fill('41')
  await button(page, 'Review changes').click()
  await expect(sentence(page, 'Enter a whole age from 42 to 120.')).toBeVisible()
  await expect(field(page, 'Plan to age')).toBeFocused()
  await checkScreen(page)

  await field(page, 'Plan to age').fill('95')
  await review(page)
  await expect(lines(page, 'Also changed')).toHaveText(['Plan to age: 41 to 95'])
  await checkScreen(page)
})

test('asks only about what the plan has', async ({ page }) => {
  await open(page, { ...plan(), properties: [], loans: [] })
  await openDialog(page)

  await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveText(['Accounts'])
  await expect(dialog(page).getByRole('textbox')).toHaveCount(3)
})

test('fits a narrow screen on both steps', async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await showSide(page, 'Plan')
  await openDialog(page)
  await checkScreen(page)
  await fillBalances(page)
  await review(page)
  await checkScreen(page)
})
