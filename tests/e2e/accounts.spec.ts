import type { BrowserContext, Locator, Page } from '@playwright/test'
import { CURRENT_DATABASE, NEWER_FORMAT, otherTab, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'
import { answer, submit, type Answers } from './starter'

// Born January 1960, living on $600,000 of savings.
const SAVINGS: Answers = {
  birthMonth: 'January',
  birthYear: '1960',
  retirementAge: '67',
  cash: '100,000',
  investments: '500,000',
  income: '0',
  spending: '24,000',
}

const RECEIVES = 'Receives your income'
const DISCARD = 'Discard your changes?'
const ELSEWHERE = 'This plan changed in another tab. Your entry is still here.'
const DELETED = 'This item was deleted in another tab.'
const NOT_SAVED = 'Not saved. Free up device storage, then save again.'
const RATE_RANGE = 'Enter a percentage from -50 to 50.'
const NEEDS_CASH = 'Your plan needs one cash account to hold unspent income.'
const CASH_ONLY = 'Your plan needs one cash account to receive your income.'
const NO_INVESTMENTS = 'No investment or retirement accounts yet.'
const UNDONE = "The projection updates right away. This can't be undone."

type StoredAccount = {
  id: string
  type: string
  name: string
  openingCents: number
  annualReturn: number | null
  annualFee: number | null
}
type StoredPlan = {
  revision: number
  accounts: StoredAccount[]
  contributions: unknown[]
  assumptions: Record<string, { value: unknown }>
}

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!
const storedAccount = async (page: Page, name: string) =>
  (await storedPlan(page)).accounts.find((account) => account.name === name)

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

const planShown = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Accounts', includeHidden: true })).toBeAttached()

async function showSide(page: Page, name: 'Plan' | 'Results') {
  await planShown(page)
  const tab = page.getByRole('tab', { name, exact: true })
  // Asked of the window, because after a resize the tabs take a moment to appear.
  if (page.viewportSize()!.width < 1024) await tab.click()
}

/** The verdict of the starting plan's shape: the money lasts, with this much left. */
async function expectLeft(page: Page, amount: string) {
  await showSide(page, 'Results')
  await expect(sentence(page, 'Your money lasts until age 95.')).toBeVisible()
  await expect(sentence(page, `About ${amount} in cash and investments would be left at age 95.`)).toBeVisible()
}

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
}

async function openPlan(page: Page) {
  await open(page)
  await answer(page, SAVINGS)
  await submit(page)
  await planShown(page)
  await showSide(page, 'Plan')
}

/** A second tab on the same plan, with its plan side on screen. */
async function secondTab(context: BrowserContext) {
  const page = await context.newPage()
  await open(page)
  await showSide(page, 'Plan')
  return page
}

const section = (page: Page) => page.getByRole('region', { name: 'Accounts' })
const rows = (page: Page) => section(page).getByRole('listitem')
const row = (page: Page, name: string) =>
  rows(page).filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
const editButton = (page: Page, name: string) =>
  section(page).getByRole('button', { name: `Edit ${name}`, exact: true })
const addButton = (page: Page) => section(page).getByRole('button', { name: 'Add account' })
const form = (page: Page) => section(page).locator('form')
const field = (page: Page, label: string) => form(page).getByLabel(label, { exact: true })
const typeSelect = (page: Page) => field(page, 'Type')
const option = (page: Page, name: string) => typeSelect(page).getByRole('option', { name, exact: true })
const formButton = (page: Page, name: string) => form(page).getByRole('button', { name, exact: true })
const dialog = (page: Page, title = DISCARD) => page.getByRole('alertdialog', { name: title })

async function save(page: Page) {
  await formButton(page, 'Save account').click()
  await expect(form(page)).toHaveCount(0)
}

/** The two rates are in a section that starts closed, unless the account has one of its own. */
async function showRates(page: Page) {
  const trigger = formButton(page, 'Return and fees')
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
}

async function change(page: Page, name: string, values: Record<string, string>) {
  await editButton(page, name).click()
  if (Object.keys(values).some((label) => label.startsWith('Yearly'))) await showRates(page)
  for (const [label, value] of Object.entries(values)) await field(page, label).fill(value)
}

const failWrites = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    Object.assign(window, { restore: () => (IDBObjectStore.prototype.put = put) })
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('No room', 'QuotaExceededError')
    }
  })

const restoreWrites = (page: Page) => page.evaluate(() => (window as unknown as { restore(): void }).restore())

async function add(page: Page, name: string, balance: string, kind: 'cash' | 'brokerage' = 'cash') {
  await addButton(page).click()
  await typeSelect(page).selectOption(kind)
  await field(page, 'Name').fill(name)
  await field(page, 'Balance').fill(balance)
  await save(page)
}

async function askToDelete(page: Page, name: string) {
  await editButton(page, name).click()
  await formButton(page, 'Delete account').click()
}

async function confirmDelete(page: Page, name: string) {
  await dialog(page, `Delete ${name}?`).getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(dialog(page, `Delete ${name}?`)).toHaveCount(0)
  await expect(form(page)).toHaveCount(0)
}

test('adds an account, which reaches the projection only on Save', async ({ page }) => {
  await openPlan(page)
  await expectLeft(page, '$392,000')
  await showSide(page, 'Plan')
  const before = await storedRecords(page)

  await addButton(page).click()
  await expect(typeSelect(page)).toHaveValue('')
  await expect(typeSelect(page)).toBeFocused()
  await expect(field(page, 'Name')).toHaveValue('')
  await expect(field(page, 'Balance')).toHaveValue('')
  await typeSelect(page).selectOption('brokerage')
  await expect(field(page, 'Name')).toHaveValue('Brokerage account')
  await field(page, 'Name').fill('Bonds')
  await field(page, 'Balance').fill('50000')
  await showRates(page)
  await field(page, 'Yearly return').fill('4')
  await field(page, 'Yearly fee').fill('0.5')
  await expect(field(page, 'Balance')).toHaveValue('50,000')

  await expectLeft(page, '$392,000')
  expect(await storedRecords(page)).toBe(before)

  await showSide(page, 'Plan')
  await save(page)
  await expect(addButton(page)).toBeFocused()
  await expect(row(page, 'Bonds')).toContainText('$50,000')
  await expect(row(page, 'Bonds')).toContainText('Brokerage account')
  await expect(row(page, 'Bonds')).toContainText('Return 4%')
  await expect(row(page, 'Bonds')).toContainText('Fee 0.5%')
  await expect(rows(page)).toHaveText([/Cash/, /Investments/, /Bonds/])
  await expectLeft(page, '$457,000')

  await page.reload()
  await expectLeft(page, '$457,000')
})

test('gives an account its own return or fee, and follows the plan when left blank', async ({ page }) => {
  await openPlan(page)

  await editButton(page, 'Investments').click()
  await expect(typeSelect(page)).toHaveValue('investment')
  await expect(field(page, 'Name')).toHaveValue('Investments')
  await expect(field(page, 'Balance')).toHaveValue('500,000')
  await expect(field(page, 'Yearly return')).toHaveCount(0)
  await showRates(page)
  await expect(field(page, 'Yearly return')).toHaveValue('')
  await expect(field(page, 'Yearly return')).toHaveAccessibleDescription('Leave blank to use 6% (default).')
  await expect(field(page, 'Yearly fee')).toHaveAccessibleDescription('Leave blank to use 0% (default).')
  await field(page, 'Yearly return').fill('4')
  await save(page)
  await expect(editButton(page, 'Investments')).toBeFocused()
  await expectLeft(page, '$60,400')
  await page.reload()
  await expectLeft(page, '$60,400')

  await showSide(page, 'Plan')
  await change(page, 'Investments', { 'Yearly return': '', 'Yearly fee': '1' })
  await save(page)
  await expectLeft(page, '$190,000')
  await page.reload()
  await expectLeft(page, '$190,000')
  expect(await storedAccount(page, 'Investments')).toMatchObject({ annualReturn: null, annualFee: 0.01 })
})

test('asks for a keyboard with a minus sign where a rate can be below zero', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  for (const name of [
    'Investment return per year',
    'Inflation per year',
    'Salary growth per year',
    'Expense growth per year',
  ]) {
    await expect(page.getByLabel(name, { exact: true })).toHaveAttribute('inputmode', 'text')
  }
  await expect(page.getByLabel('Investment fees per year', { exact: true })).toHaveAttribute('inputmode', 'decimal')

  await editButton(page, 'Investments').click()
  await showRates(page)
  await expect(field(page, 'Yearly return')).toHaveAttribute('inputmode', 'text')
  await expect(field(page, 'Yearly fee')).toHaveAttribute('inputmode', 'decimal')
})

test("keeps an account's own rate when the plan's rate changes to differ from it", async ({ page }) => {
  await openPlan(page)

  await change(page, 'Investments', { 'Yearly return': '6' })
  await save(page)
  await expect(row(page, 'Investments')).toContainText('Return 6%')
  await expectLeft(page, '$392,000')

  await showSide(page, 'Plan')
  const { revision } = await storedPlan(page)
  await page.getByLabel('Investment return per year').fill('4')
  await page.getByLabel('Investment return per year').blur()
  await expect.poll(async () => (await storedPlan(page)).revision).toBe(revision + 1)

  await expectLeft(page, '$392,000')
  await showSide(page, 'Plan')
  await editButton(page, 'Investments').click()
  await expect(field(page, 'Yearly return')).toHaveValue('6')
  await expect(field(page, 'Yearly return')).toHaveAccessibleDescription(
    'Leave blank to use 4% (from your assumptions).',
  )
})

test('shows cash at 0%, a zero balance as $0, and which account takes unspent income', async ({ page }) => {
  await openPlan(page)

  await addButton(page).click()
  await showRates(page)
  await expect(field(page, 'Yearly return')).toHaveAccessibleDescription('Leave blank to use 0% (default).')
  await expect(field(page, 'Yearly fee')).toHaveAccessibleDescription('Leave blank to use 0% (default).')
  await typeSelect(page).selectOption('savings')
  await field(page, 'Name').fill('Envelope')
  await field(page, 'Balance').fill('0')
  await save(page)

  await expect(row(page, 'Envelope')).toContainText('$0')
  await expect(row(page, 'Cash')).toContainText(RECEIVES)
  await expect(sentence(page, RECEIVES)).toHaveCount(1)
})

test('reports wrong entries on Save, and focuses the first', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  await addButton(page).click()
  await typeSelect(page).selectOption('cash')
  await field(page, 'Name').fill('')
  await formButton(page, 'Save account').click()

  await expect(field(page, 'Name')).toBeFocused()
  await expect(field(page, 'Name')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'Name')).toHaveAccessibleDescription('Enter name.')
  await expect(field(page, 'Balance')).toHaveAccessibleDescription('Enter balance.')

  await field(page, 'Name').fill('Bonds')
  await expect(field(page, 'Name')).not.toHaveAttribute('aria-invalid', 'true')
  await field(page, 'Balance').fill('abc')
  await expect(sentence(page, 'Enter an amount such as 5,000.')).toBeVisible()
  await field(page, 'Balance').fill('100')
  await showRates(page)
  await field(page, 'Yearly return').fill('51')
  await field(page, 'Yearly fee').fill('11')
  await formButton(page, 'Save account').click()

  await expect(field(page, 'Yearly return')).toBeFocused()
  await expect(sentence(page, RATE_RANGE)).toBeVisible()
  await expect(sentence(page, 'Enter a percentage from 0 to 10.')).toBeVisible()
  expect(await storedRecords(page)).toBe(before)
})

test('asks before dropping typed changes, on Cancel and on Escape', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  // A new account that was given no type is named nothing, and is not a change.
  await addButton(page).click()
  await typeSelect(page).selectOption('brokerage')
  await typeSelect(page).selectOption('')
  await expect(field(page, 'Name')).toHaveValue('')
  await formButton(page, 'Cancel').click()
  await expect(form(page)).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0)

  await editButton(page, 'Cash').click()
  await formButton(page, 'Cancel').click()
  await expect(form(page)).toHaveCount(0)
  await expect(editButton(page, 'Cash')).toBeFocused()

  await editButton(page, 'Cash').click()
  await field(page, 'Name').focus()
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(editButton(page, 'Cash')).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)

  await change(page, 'Cash', { Balance: '1' })
  await formButton(page, 'Cancel').click()
  await expect(dialog(page)).toContainText('What you typed in Cash has not been saved.')
  await expect(dialog(page).getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  // Gone, and not merely fading: a dialog that reopens mid-fade remembers where focus was the first time.
  await expect(dialog(page)).toHaveCount(0)
  await expect(field(page, 'Balance')).toHaveValue('1')

  await field(page, 'Balance').focus()
  await page.keyboard.press('Escape')
  await expect(dialog(page).getByRole('button', { name: 'Keep editing' })).toBeFocused()
  // Escape in the dialog keeps the entry, and does not ask a second time.
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(field(page, 'Balance')).toHaveValue('1')
  await expect(field(page, 'Balance')).toBeFocused()

  await page.keyboard.press('Escape')
  await dialog(page).getByRole('button', { name: 'Discard changes' }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(editButton(page, 'Cash')).toBeFocused()
  expect(await storedRecords(page)).toBe(before)
})

test('keeps one form open, and asks before switching from a changed one', async ({ page }) => {
  await openPlan(page)

  await editButton(page, 'Cash').click()
  await editButton(page, 'Investments').click()
  await expect(form(page)).toHaveCount(1)
  await field(page, 'Name').fill('Funds')

  await addButton(page).click()
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  await expect(field(page, 'Name')).toHaveValue('Funds')

  await editButton(page, 'Cash').click()
  await dialog(page).getByRole('button', { name: 'Discard changes' }).click()
  await expect(form(page)).toHaveCount(1)
  await expect(field(page, 'Name')).toHaveValue('Cash')
  await expect(typeSelect(page)).toBeFocused()
  await expect(editButton(page, 'Investments')).toBeVisible()
})

test('asks before the page is left only while there are typed changes', async ({ page }) => {
  await openPlan(page)
  const warns = () =>
    page.evaluate(() => {
      const leaving = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(leaving)
      return leaving.defaultPrevented
    })

  await editButton(page, 'Cash').click()
  expect(await warns()).toBe(false)
  await field(page, 'Name').fill('Wallet')
  await expect.poll(warns).toBe(true)
  await save(page)
  await expect.poll(warns).toBe(false)
})

test('keeps the entry when another tab saved first', async ({ context, page }) => {
  await openPlan(page)
  const other = await secondTab(context)

  await page.bringToFront()
  await change(page, 'Investments', { 'Yearly return': '4' })
  await other.bringToFront()
  await change(other, 'Cash', { Balance: '200,000' })
  await save(other)

  await page.bringToFront()
  await formButton(page, 'Save account').click()
  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  await expect(field(page, 'Yearly return')).toHaveValue('4')
  expect((await storedAccount(page, 'Investments'))!.annualReturn).toBeNull()

  await formButton(page, 'Save over the latest version').click()
  await expect(form(page)).toHaveCount(0)
  expect((await storedAccount(page, 'Investments'))!.annualReturn).toBe(0.04)
  expect((await storedAccount(page, 'Cash'))!.openingCents).toBe(20_000_000)

  await change(page, 'Investments', { 'Yearly return': '5' })
  await other.bringToFront()
  await change(other, 'Investments', { 'Yearly fee': '1' })
  await save(other)

  await page.bringToFront()
  await formButton(page, 'Save account').click()
  await formButton(page, 'Discard my changes and reload').click()
  await expect(field(page, 'Yearly return')).toHaveValue('4')
  await expect(field(page, 'Yearly fee')).toHaveValue('1')
  await expect(sentence(page, ELSEWHERE)).toHaveCount(0)
  expect((await storedAccount(page, 'Investments'))!.annualReturn).toBe(0.04)
})

test('says when the account was deleted in another tab', async ({ context, page }) => {
  await openPlan(page)
  const other = await otherTab(context)
  const removeInvestments = async () => {
    const plan = await storedPlan(other)
    const accounts = plan.accounts.filter((account) => account.name !== 'Investments')
    await writePlan(other, { ...plan, revision: plan.revision + 1, accounts }, CURRENT_DATABASE)
  }

  await page.bringToFront()
  await change(page, 'Investments', { Balance: '400,000' })
  await removeInvestments()
  await formButton(page, 'Save account').click()
  await expect(sentence(page, DELETED)).toBeVisible()
  await expect(field(page, 'Balance')).toHaveValue('400,000')

  await formButton(page, 'Save it again').click()
  await expect(form(page)).toHaveCount(0)
  expect((await storedAccount(page, 'Investments'))!.openingCents).toBe(40_000_000)

  await change(page, 'Investments', { Balance: '1' })
  await removeInvestments()
  await formButton(page, 'Save account').click()
  await formButton(page, 'Discard changes').click()
  await expect(form(page)).toHaveCount(0)
  expect(await storedAccount(page, 'Investments')).toBeUndefined()
})

test('does not see a value saved while the form is open as a conflict', async ({ page }) => {
  await openPlan(page)
  await addButton(page).click()
  await typeSelect(page).selectOption('brokerage')
  await field(page, 'Name').fill('Bonds')
  await field(page, 'Balance').fill('50,000')

  const { revision } = await storedPlan(page)
  await page.getByLabel('Inflation per year').fill('3')
  await page.getByLabel('Inflation per year').blur()
  await expect.poll(async () => (await storedPlan(page)).revision).toBe(revision + 1)

  await save(page)
  const plan = await storedPlan(page)
  expect([plan.accounts.length, plan.assumptions.inflation!.value]).toEqual([3, 0.03])
})

test('keeps every typed value when the write fails', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await change(page, 'Cash', { Name: 'Wallet', Balance: '1,234.5', 'Yearly return': '2', 'Yearly fee': '0.25' })
  await failWrites(page)

  await formButton(page, 'Save account').click()

  await expect(sentence(page, NOT_SAVED)).toBeVisible()
  for (const [label, value] of [
    ['Name', 'Wallet'],
    ['Balance', '1,234.50'],
    ['Yearly return', '2'],
    ['Yearly fee', '0.25'],
  ] as const) {
    await expect(field(page, label)).toHaveValue(value)
  }
  expect(await storedRecords(page)).toBe(before)

  await restoreWrites(page)
  await save(page)
  expect(await storedAccount(page, 'Wallet')).toMatchObject({ openingCents: 123_450, annualFee: 0.0025 })
})

test('offers no adding or editing in a plan from a newer version', async ({ context, page }) => {
  await openPlan(page)
  const plan = await storedPlan(page)
  const other = await otherTab(context)
  await writePlan(other, { ...plan, schemaVersion: NEWER_FORMAT }, CURRENT_DATABASE)

  await page.reload()
  await showSide(page, 'Plan')

  await expect(addButton(page)).toBeDisabled()
  await expect(editButton(page, 'Cash')).toBeDisabled()
  await expect(editButton(page, 'Investments')).toBeDisabled()
})

test('deletes an account once confirmed, and updates the projection', async ({ page }) => {
  await openPlan(page)
  await add(page, 'Bonds', '50,000', 'brokerage')
  await change(page, 'Bonds', { 'Yearly return': '4', 'Yearly fee': '0.5' })
  await save(page)
  await expectLeft(page, '$457,000')

  await showSide(page, 'Plan')
  await askToDelete(page, 'Bonds')
  const asked = dialog(page, 'Delete Bonds?')
  await expect(asked).toContainText(UNDONE)
  await expect(asked.getByRole('button', { name: 'Keep it' })).toBeFocused()
  await confirmDelete(page, 'Bonds')

  await expect(addButton(page)).toBeFocused()
  await expect(addButton(page)).toBeInViewport()
  await expect(rows(page)).toHaveText([/Cash/, /Investments/])
  await expectLeft(page, '$392,000')
  await page.reload()
  await expectLeft(page, '$392,000')

  await showSide(page, 'Plan')
  await expect(sentence(page, NO_INVESTMENTS)).toHaveCount(0)
  await askToDelete(page, 'Investments')
  await confirmDelete(page, 'Investments')
  await expect(sentence(page, NO_INVESTMENTS)).toBeVisible()
})

test('says before deleting an account that what is added to it stops', async ({ page }) => {
  const stops = 'What you add to it stops.'
  await openPlan(page)
  await addButton(page).click()
  await typeSelect(page).selectOption('brokerage')
  await field(page, 'Balance').fill('1,000')
  await form(page).getByRole('radio', { name: 'A set amount', exact: true }).click()
  await field(page, 'Amount').fill('100')
  await save(page)

  await askToDelete(page, 'Brokerage account')
  const asked = dialog(page, 'Delete Brokerage account?')
  await expect(asked).toContainText(`${UNDONE} ${stops}`)
  await confirmDelete(page, 'Brokerage account')
  expect((await storedPlan(page)).contributions).toEqual([])

  await askToDelete(page, 'Investments')
  await expect(dialog(page, 'Delete Investments?')).toContainText(UNDONE)
  await expect(dialog(page, 'Delete Investments?')).not.toContainText(stops)
})

test('keeps the account when the deletion is not confirmed', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await askToDelete(page, 'Investments')

  await dialog(page, 'Delete Investments?').getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page, 'Delete Investments?')).toHaveCount(0)
  await expect(formButton(page, 'Delete account')).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(dialog(page, 'Delete Investments?').getByRole('button', { name: 'Keep it' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'Delete Investments?')).toHaveCount(0)
  await expect(form(page)).toHaveCount(1)
  expect(await storedRecords(page)).toBe(before)
})

test('says so when the account could not be deleted', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await askToDelete(page, 'Investments')
  await failWrites(page)
  await dialog(page, 'Delete Investments?').getByRole('button', { name: 'Delete account', exact: true }).click()

  await expect(dialog(page, 'Delete Investments?')).toHaveCount(0)
  await expect(sentence(page, 'Investments was not deleted. Try again.')).toBeVisible()
  await expect(field(page, 'Balance')).toHaveValue('500,000')
  expect(await storedRecords(page)).toBe(before)

  await restoreWrites(page)
  await formButton(page, 'Delete account').click()
  await confirmDelete(page, 'Investments')
  expect(await storedAccount(page, 'Investments')).toBeUndefined()
})

test('keeps one cash account, and moves the unspent income badge to the next', async ({ page }) => {
  await openPlan(page)

  await editButton(page, 'Cash').click()
  await expect(formButton(page, 'Delete account')).toBeDisabled()
  await expect(formButton(page, 'Delete account')).toHaveAccessibleDescription(NEEDS_CASH)
  await expect(sentence(page, NEEDS_CASH)).toBeVisible()
  await expect(option(page, 'Brokerage account')).toBeDisabled()
  await expect(option(page, 'Savings account')).toBeEnabled()
  await expect(typeSelect(page)).toHaveValue('cash')
  await formButton(page, 'Cancel').click()

  await add(page, 'Envelope', '10')
  await askToDelete(page, 'Cash')
  await confirmDelete(page, 'Cash')
  await expect(row(page, 'Envelope')).toContainText(RECEIVES)
  await expect(sentence(page, RECEIVES)).toHaveCount(1)

  await editButton(page, 'Envelope').click()
  await expect(formButton(page, 'Delete account')).toBeDisabled()
  await expect(option(page, 'Brokerage account')).toBeDisabled()
})

test('keeps one cash account when another tab deletes the other one', async ({ context, page }) => {
  await openPlan(page)
  await add(page, 'Envelope', '10')
  const other = await secondTab(context)

  await page.bringToFront()
  await editButton(page, 'Cash').click()
  await typeSelect(page).selectOption('brokerage')
  await other.bringToFront()
  await askToDelete(other, 'Envelope')
  await confirmDelete(other, 'Envelope')

  await page.bringToFront()
  await expect(formButton(page, 'Delete account')).toBeDisabled()
  await formButton(page, 'Save account').click()

  await expect(sentence(page, NEEDS_CASH)).toHaveCount(1)
  await expect(sentence(page, CASH_ONLY)).toHaveCount(1)
  await expect(typeSelect(page)).toHaveValue('brokerage')
  expect((await storedAccount(page, 'Cash'))!.type).toBe('cash')

  await typeSelect(page).selectOption('cash')
  await formButton(page, 'Save account').click()
  await formButton(page, 'Save over the latest version').click()
  await expect(form(page)).toHaveCount(0)
  expect((await storedPlan(page)).accounts.map((account) => account.type)).toEqual(['cash', 'investment'])
})

test('shows a long name with accents and emoji in the row and the dialog title', async ({ page }) => {
  const name = 'Épargne-été-Müller-São-Tomé-'.padEnd(56, 'é') + '🏦🌱'
  expect(name).toHaveLength(60)
  await openPlan(page)
  await add(page, name, '1')

  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  await expect(row(page, name)).toBeVisible()
  expect(await fits()).toBe(true)

  await askToDelete(page, name)
  const title = page.getByRole('heading', { name: `Delete ${name}?` })
  await expect(title).toBeInViewport({ ratio: 1 })
  expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await fits()).toBe(true)
  await confirmDelete(page, name)
})

test('scrolls a list of 30 accounts, and stays usable after a delete at the end', async ({ page }) => {
  await openPlan(page)
  const plan = await storedPlan(page)
  const cash = plan.accounts[0]!
  const more = Array.from({ length: 28 }, (_, index) => ({ ...cash, id: `more-${index}`, name: `Jar ${index + 1}` }))
  await writePlan(page, { ...plan, accounts: [...plan.accounts, ...more] }, CURRENT_DATABASE)
  await page.reload()
  await showSide(page, 'Plan')
  await expect(rows(page)).toHaveCount(30)

  await askToDelete(page, 'Jar 28')
  await confirmDelete(page, 'Jar 28')
  await expect(rows(page)).toHaveCount(29)
  await expect(addButton(page)).toBeFocused()
  await expect(addButton(page)).toBeInViewport()

  // Side by side, the plan side scrolls by itself. On a narrow screen the page does.
  const scrolled = await section(page).evaluate((element) => ({
    panel: element.closest('[data-slot="tabs-content"]')!.scrollTop,
    page: window.scrollY,
  }))
  const wide = page.viewportSize()!.width >= 1024
  expect(scrolled.panel > 0).toBe(wide)
  expect(scrolled.page > 0).toBe(!wide)

  // Focus is never left behind the verdict or the tabs, which lie over the top of a narrow screen.
  const uncovered = (target: Locator) =>
    target.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    })
  await editButton(page, 'Jar 1').click()
  await expect(typeSelect(page)).toBeFocused()
  await expect.poll(() => uncovered(typeSelect(page))).toBe(true)

  // Scrolled well past the row, which closing the form brings back.
  await addButton(page).scrollIntoViewIfNeeded()
  await page.keyboard.press('Escape')
  await expect(editButton(page, 'Jar 1')).toBeFocused()
  await expect.poll(() => uncovered(editButton(page, 'Jar 1'))).toBe(true)
})

test('adds and deletes an account by keyboard alone', async ({ browserName, page }) => {
  // WebKit keeps buttons out of the plain Tab order on a Mac.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab'
  async function tabTo(target: Locator, key = tab) {
    for (let presses = 0; presses < 20; presses++) {
      await page.keyboard.press(key)
      if (await target.evaluate((element) => element === document.activeElement)) return
    }
    await expect(target).toBeFocused()
  }

  await openPlan(page)
  await addButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(typeSelect(page)).toBeFocused()
  await page.keyboard.type('Brokerage')
  await expect(typeSelect(page)).toHaveValue('brokerage')
  await tabTo(field(page, 'Name'))
  await page.keyboard.type('Bonds')
  await tabTo(field(page, 'Balance'))
  await page.keyboard.type('50000')
  await page.keyboard.press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(addButton(page)).toBeFocused()

  // The row comes with the stored plan, a moment after the form has gone.
  await expect(editButton(page, 'Bonds')).toBeVisible()
  await tabTo(editButton(page, 'Bonds'), back)
  await page.keyboard.press('Enter')
  await expect(typeSelect(page)).toBeFocused()
  await tabTo(formButton(page, 'Delete account'))
  await page.keyboard.press('Enter')
  const asked = dialog(page, 'Delete Bonds?')
  await expect(asked.getByRole('button', { name: 'Keep it' })).toBeFocused()
  await tabTo(asked.getByRole('button', { name: 'Delete account', exact: true }))
  await page.keyboard.press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(addButton(page)).toBeFocused()
  expect(await storedAccount(page, 'Bonds')).toBeUndefined()
})
