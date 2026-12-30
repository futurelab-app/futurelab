import type { BrowserContext, Page } from '@playwright/test'
import { CURRENT_DATABASE, otherTab, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'
import { checkScreen } from './screens'
import { answer, submit, type Answers } from './starter'

// Born January 1960, living on $600,000 of savings and spending $24,000 a year.
const SAVINGS: Answers = {
  birthMonth: 'January',
  birthYear: '1960',
  retirementAge: '67',
  cash: '100,000',
  investments: '500,000',
  income: '0',
  spending: '24,000',
}

const NOT_SAVED = 'Not saved. Free up device storage, then save again.'
const ELSEWHERE = 'This plan changed in another tab. Your entry is still here.'
const EMPTY = 'Add a mortgage, car loan or other debt so your net worth counts it.'
const QUESTION = 'Does your spending already include this payment?'
const YES_OR_NO = 'Choose yes or no.'
const LOWER_OR_NOT = 'Choose whether to lower it.'
const WHICH = 'Choose which expense includes it.'
const NO_SPENDING = 'You have no spending entered, so nothing needs lowering.'
const UNCHANGED = 'Leave it unchanged (the payment would count twice)'
const NOT_CHANGED = 'Your expenses were not changed. Check that they do not include this payment.'
const DELETE_BODY =
  "Your expenses stay as they are. If you lowered one for this loan, raise it again. This can't be undone."
const PAYOFF = 'Paid off in December 2031 if every payment is made. About $3,199 of interest from now.'
const STILL_OWED = 'Still owed at the end of the plan'
const TOO_LARGE =
  'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.'
const uncovered = (interest: string) =>
  `This payment does not cover the interest of about ${interest} a month, so the debt would never be paid off. Enter a higher payment.`

type StoredLoan = {
  id: string
  kind: string
  name: string
  balanceCents: number
  annualRate: number
  paymentCents: number
  balanceMonth: string | null
}
type StoredExpense = { id: string; name: string; amountCents: number; frequency: string }
type StoredPlan = { revision: number; loans: StoredLoan[]; expenses: StoredExpense[] }

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!
const spending = async (page: Page) => (await storedPlan(page)).expenses.map((expense) => expense.amountCents)

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

const planShown = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Loans and debts', includeHidden: true })).toBeAttached()

async function showSide(page: Page, name: 'Plan' | 'Results') {
  await planShown(page)
  const tab = page.getByRole('tab', { name, exact: true })
  // Asked of the window, because after a resize the tabs take a moment to appear.
  if (page.viewportSize()!.width < 1024) await tab.click()
}

async function open(page: Page) {
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await page.goto('./')
}

async function openPlan(page: Page, answers: Answers = SAVINGS) {
  await open(page)
  await answer(page, answers)
  await submit(page)
  await showSide(page, 'Plan')
}

const section = (page: Page) => page.getByRole('region', { name: 'Loans and debts', exact: true })
const rows = (page: Page) => section(page).getByRole('listitem')
const editButton = (page: Page, name: string) =>
  section(page).getByRole('button', { name: `Edit ${name}`, exact: true })
const row = (page: Page, name: string) =>
  rows(page).filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
const addButton = (page: Page) => section(page).getByRole('button', { name: 'Add loan' })
const form = (page: Page) => section(page).locator('form')
const field = (page: Page, label: string) => form(page).getByLabel(label, { exact: true })
const formButton = (page: Page, name: string) => form(page).getByRole('button', { name, exact: true })
const question = (page: Page, name: string | RegExp) => form(page).getByRole('radiogroup', { name })
const choose = (page: Page, asked: string | RegExp, answered: string | RegExp) =>
  question(page, asked)
    .getByRole('radio', { name: answered, exact: typeof answered === 'string' })
    .click()
const includes = (page: Page, answered: 'Yes' | 'No') => choose(page, QUESTION, answered)
const WOULD_GO = / would go from /
const dialog = (page: Page, title: string) => page.getByRole('alertdialog', { name: title })

type Terms = { balance?: string; rate?: string; payment?: string; name?: string }

/** By default a car loan of $20,000 at 6%, paying $400 a month. */
async function fill(page: Page, { balance = '20000', rate = '6', payment = '400', name }: Terms = {}) {
  await field(page, 'Type').selectOption('auto')
  if (name !== undefined) await field(page, 'Name').fill(name)
  await field(page, 'Amount still owed').fill(balance)
  await field(page, 'Interest rate per year').fill(rate)
  await field(page, 'Monthly payment').fill(payment)
}

async function add(page: Page, terms: Terms = {}) {
  await addButton(page).click()
  await fill(page, terms)
}

const press = (page: Page) => formButton(page, 'Save loan').click()

async function save(page: Page) {
  await press(page)
  await expect(form(page)).toHaveCount(0)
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

/** A second tab on the same plan, with its plan side on screen. */
async function secondTab(context: BrowserContext) {
  const page = await context.newPage()
  await open(page)
  await showSide(page, 'Plan')
  return page
}

/** Changes the stored plan as an earlier visit could have left it, and opens the app on it. */
async function reopenWith(page: Page, context: BrowserContext, change: (plan: StoredPlan) => object) {
  const plan = await storedPlan(page)
  const other = await otherTab(context)
  await writePlan(other, { ...plan, ...change(plan), revision: plan.revision + 1 }, CURRENT_DATABASE)
  await other.close()
  await page.reload()
  await showSide(page, 'Plan')
}

const expenses = (page: Page) => page.getByRole('region', { name: 'Expenses', exact: true })

test('adds a loan, shows when it is paid off, and lowers the spending that included it', async ({ page }) => {
  await openPlan(page)
  await expect(section(page).getByRole('heading', { name: 'No loans or debts' })).toBeVisible()
  await expect(sentence(page, EMPTY)).toBeVisible()
  const { revision } = await storedPlan(page)

  await addButton(page).click()
  await expect(field(page, 'Type')).toHaveValue('')
  await expect(field(page, 'Type')).toBeFocused()
  await field(page, 'Type').selectOption('auto')
  await expect(field(page, 'Name')).toHaveValue('Car loan')
  await expect(field(page, 'Type')).toHaveAccessibleDescription('A loan for a car or other vehicle.')
  await field(page, 'Amount still owed').fill('20000')
  await field(page, 'Interest rate per year').fill('6')
  await expect(form(page).getByText(/^Paid off/)).toHaveCount(0)
  await field(page, 'Monthly payment').fill('386.66')
  await expect(sentence(page, PAYOFF)).toBeVisible()
  await expect(question(page, QUESTION).getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(field(page, 'Which expense includes it?')).toHaveCount(0)

  await field(page, 'Monthly payment').fill('400')
  await includes(page, 'Yes')
  await expect(field(page, 'Which expense includes it?').locator('option')).toHaveText(['Living expenses'])
  await expect(question(page, 'Living expenses would go from $24,000 to $19,200 per year.')).toBeVisible()
  await expect(question(page, WOULD_GO).getByRole('radio', { checked: true })).toHaveCount(0)
  expect(await spending(page)).toEqual([2_400_000])
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  await save(page)

  await expect(addButton(page)).toBeFocused()
  await expect(row(page, 'Car loan')).toContainText('$20,000 owed')
  await expect(row(page, 'Car loan')).toContainText('Car loan')
  await expect(row(page, 'Car loan')).toContainText('$400 a month at 6%')
  await expect(row(page, 'Car loan')).toContainText(/Paid off in \w+ 2031 if every payment is made/)
  const stored = await storedPlan(page)
  expect(stored.revision).toBe(revision + 1)
  expect(stored.expenses.map((expense) => expense.amountCents)).toEqual([1_920_000])
  expect(stored.loans).toEqual([
    expect.objectContaining({
      kind: 'auto',
      name: 'Car loan',
      balanceCents: 2_000_000,
      annualRate: 0.06,
      paymentCents: 40_000,
      balanceMonth: '2027-01',
    }),
  ])
  await expect(expenses(page).getByRole('listitem')).toContainText('$19,200 per year')

  await page.reload()
  await showSide(page, 'Plan')
  await expect(row(page, 'Car loan')).toContainText('$20,000 owed')
})

test('asks about spending, and leaves it alone unless lowering is chosen', async ({ page }) => {
  await openPlan(page)

  await add(page)
  await press(page)
  await expect(sentence(page, YES_OR_NO)).toBeVisible()
  await expect(question(page, QUESTION).getByRole('radio', { name: 'Yes' })).toBeFocused()
  await includes(page, 'Yes')
  await press(page)
  await expect(sentence(page, LOWER_OR_NOT)).toBeVisible()
  expect((await storedPlan(page)).loans).toEqual([])
  await choose(page, WOULD_GO, UNCHANGED)
  await save(page)
  expect(await spending(page)).toEqual([2_400_000])

  await add(page, { name: 'Second' })
  await includes(page, 'No')
  await expect(field(page, 'Which expense includes it?')).toHaveCount(0)
  await save(page)
  expect(await spending(page)).toEqual([2_400_000])
  expect((await storedPlan(page)).loans).toHaveLength(2)
})

test('says so when the expense is too small, and saves without lowering it', async ({ page }) => {
  await openPlan(page, { ...SAVINGS, spending: '3,600' })
  await add(page)
  await includes(page, 'Yes')

  await expect(
    sentence(
      page,
      'Living expenses is $3,600 per year, less than this payment. Choose another expense, or save and lower your spending yourself.',
    ),
  ).toBeVisible()
  await expect(question(page, WOULD_GO)).toHaveCount(0)
  await expect(form(page).getByRole('radio', { name: /^Lower it to/ })).toHaveCount(0)
  await save(page)
  expect(await spending(page)).toEqual([360_000])
})

test('says that nothing needs lowering when no spending is entered', async ({ page }) => {
  await openPlan(page, { ...SAVINGS, spending: '0' })
  await add(page)
  await includes(page, 'Yes')

  await expect(sentence(page, NO_SPENDING)).toBeVisible()
  await save(page)
  expect((await storedPlan(page)).loans).toHaveLength(1)
})

test('lowers only the expense that is picked, and asks again when another one is picked', async ({ page, context }) => {
  await openPlan(page)
  await reopenWith(page, context, (plan) => ({
    expenses: [...plan.expenses, { ...plan.expenses[0]!, id: 'other', name: 'Housing', amountCents: 3_000_000 }],
  }))

  await add(page)
  await includes(page, 'Yes')
  await expect(field(page, 'Which expense includes it?')).toHaveValue('')
  await press(page)
  await expect(field(page, 'Which expense includes it?')).toHaveAccessibleDescription(WHICH)

  await field(page, 'Which expense includes it?').selectOption({ label: 'Living expenses' })
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  await field(page, 'Which expense includes it?').selectOption({ label: 'Housing' })
  await expect(question(page, 'Housing would go from $30,000 to $25,200 per year.')).toBeVisible()
  await expect(question(page, WOULD_GO).getByRole('radio', { checked: true })).toHaveCount(0)
  await choose(page, WOULD_GO, 'Lower it to $25,200')
  await save(page)

  expect(await spending(page)).toEqual([2_400_000, 2_520_000])
})

test('writes neither the loan nor the expense when the write fails', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await add(page)
  await includes(page, 'Yes')
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  await failWrites(page)

  await press(page)

  await expect(sentence(page, NOT_SAVED)).toBeVisible()
  await expect(field(page, 'Amount still owed')).toHaveValue('20,000')
  await expect(field(page, 'Interest rate per year')).toHaveValue('6')
  await expect(field(page, 'Monthly payment')).toHaveValue('400')
  await expect(question(page, WOULD_GO).getByRole('radio', { name: 'Lower it to $19,200' })).toBeChecked()
  expect(await storedRecords(page)).toBe(before)

  await restoreWrites(page)
  await save(page)
  expect(await spending(page)).toEqual([1_920_000])
  expect((await storedPlan(page)).loans).toHaveLength(1)
})

test('lowers from the amount another tab saved, and only after saying that the plan changed', async ({
  context,
  page,
}) => {
  await openPlan(page)
  const other = await secondTab(context)

  await page.bringToFront()
  await add(page)
  await includes(page, 'Yes')
  await choose(page, WOULD_GO, 'Lower it to $19,200')

  await other.bringToFront()
  await expenses(other).getByRole('button', { name: 'Edit Living expenses' }).click()
  await expenses(other).getByLabel('Amount', { exact: true }).fill('30,000')
  await expenses(other).getByRole('button', { name: 'Save expense' }).click()
  await expect(expenses(other).locator('form')).toHaveCount(0)

  await page.bringToFront()
  await expect(question(page, 'Living expenses would go from $30,000 to $25,200 per year.')).toBeVisible()
  await press(page)
  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  expect(await spending(page)).toEqual([3_000_000])
  expect((await storedPlan(page)).loans).toEqual([])

  await formButton(page, 'Save over the latest version').click()
  await expect(form(page)).toHaveCount(0)
  expect(await spending(page)).toEqual([2_520_000])
  expect((await storedPlan(page)).loans).toHaveLength(1)
})

test('lowers nothing when the expense changed without this tab having shown it', async ({ context, page }) => {
  await openPlan(page)
  await add(page)
  await includes(page, 'Yes')
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  // Written past the app's own database code, so this tab is not told of it.
  const plan = await storedPlan(page)
  const other = await otherTab(context)
  const changed = [{ ...plan.expenses[0]!, amountCents: 3_000_000 }]
  await writePlan(other, { ...plan, revision: plan.revision + 1, expenses: changed }, CURRENT_DATABASE)
  const before = await storedRecords(page)

  await press(page)
  await formButton(page, 'Save over the latest version').click()

  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  await expect(field(page, 'Monthly payment')).toHaveValue('400')
  expect(await storedRecords(page)).toBe(before)
})

test('asks again when the chosen expense was deleted in another tab', async ({ context, page }) => {
  await openPlan(page)
  const other = await secondTab(context)

  await page.bringToFront()
  await add(page)
  await includes(page, 'Yes')
  await choose(page, WOULD_GO, 'Lower it to $19,200')

  await other.bringToFront()
  await expenses(other).getByRole('button', { name: 'Edit Living expenses' }).click()
  await expenses(other).getByRole('button', { name: 'Delete expense' }).click()
  await dialog(other, 'Delete Living expenses?').getByRole('button', { name: 'Delete expense' }).click()
  await expect(expenses(other).locator('form')).toHaveCount(0)

  await page.bringToFront()
  await expect(sentence(page, NO_SPENDING)).toBeVisible()
  await press(page)
  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  expect((await storedPlan(page)).loans).toEqual([])

  await formButton(page, 'Save over the latest version').click()
  await expect(form(page)).toHaveCount(0)
  expect((await storedPlan(page)).loans).toHaveLength(1)
  expect(await spending(page)).toEqual([])
})

test('refuses a payment that does not cover the interest, and keeps rate and balance in range', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  await addButton(page).click()
  await press(page)
  await expect(field(page, 'Type')).toBeFocused()
  await expect(field(page, 'Type')).toHaveAccessibleDescription('Choose a type.')
  await expect(field(page, 'Name')).toHaveAccessibleDescription('Enter name.')
  await expect(sentence(page, 'Enter an amount such as 15,000.')).toBeVisible()
  await expect(sentence(page, 'Enter a percentage from 0 to 50.')).toBeVisible()
  await expect(sentence(page, 'Enter an amount such as 400.')).toBeVisible()
  await expect(sentence(page, YES_OR_NO)).toBeVisible()

  await fill(page, { balance: '10,000', rate: '12', payment: '0' })
  await includes(page, 'No')
  await press(page)
  await expect(sentence(page, 'Enter an amount such as 400.')).toBeVisible()

  await field(page, 'Monthly payment').fill('100')
  await expect(sentence(page, uncovered('$100'))).toBeVisible()
  await expect(form(page).getByText(/^Paid off/)).toHaveCount(0)
  await press(page)
  await expect(field(page, 'Monthly payment')).toBeFocused()
  await expect(sentence(page, uncovered('$100'))).toBeVisible()

  await field(page, 'Interest rate per year').fill('50.01')
  await press(page)
  await expect(sentence(page, 'Enter a percentage from 0 to 50.')).toBeVisible()
  expect(await storedRecords(page)).toBe(before)

  await field(page, 'Interest rate per year').fill('12')
  await field(page, 'Monthly payment').fill('100.01')
  await expect(sentence(page, uncovered('$100'))).toHaveCount(0)
  await save(page)

  await add(page, { name: 'Steep', balance: '10,000', rate: '50', payment: '500' })
  await includes(page, 'No')
  await save(page)

  await add(page, { name: 'Done', balance: '0', rate: '6', payment: '400' })
  await expect(sentence(page, 'Paid off.')).toBeVisible()
  await includes(page, 'No')
  await save(page)

  await expect(row(page, 'Done')).toContainText('$0 owed')
  await expect(row(page, 'Done').getByText('Paid off', { exact: true })).toBeVisible()
  expect((await storedPlan(page)).loans.map((loan) => loan.annualRate)).toEqual([0.12, 0.5, 0.06])
})

test('shows loan payments until the payoff month and none after, and what is owed falls to nothing', async ({
  page,
}) => {
  await openPlan(page)
  await add(page, { payment: '386.66' })
  await includes(page, 'No')
  await save(page)

  await showSide(page, 'Results')
  await page.getByRole('button', { name: 'Future dollars' }).click()
  const table = page.getByRole('region', { name: /^Year by year/ })
  const names = await table.getByRole('columnheader').allTextContents()
  const shown = async (rowName: RegExp, column: string) => {
    const cell = table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: rowName }) })
      .getByRole('cell')
    // The year is the header of its row, so the cells start at the second column.
    return (await cell.allTextContents())[names.indexOf(column) - 1]
  }

  expect(await shown(/^2030 /, 'Loan payments')).toBe('$4,640')
  expect(await shown(/^2030 /, 'Owed')).not.toBe('$0')
  expect(await shown(/^2031 /, 'Loan payments')).toBe('$4,640')
  expect(await shown(/^2031 /, 'Owed')).toBe('$0')
  expect(await shown(/^2032 /, 'Loan payments')).toBe('$0')
  expect(await shown(/^2032 /, 'Owed')).toBe('$0')
})

test('edits a loan without asking about spending, and deletes it asking first', async ({ page }) => {
  await openPlan(page)
  await add(page)
  await includes(page, 'Yes')
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  await save(page)

  await editButton(page, 'Car loan').click()
  await expect(field(page, 'Amount still owed')).toHaveValue('20,000')
  await expect(field(page, 'Interest rate per year')).toHaveValue('6')
  await expect(field(page, 'Monthly payment')).toHaveValue('400')
  await expect(question(page, QUESTION)).toHaveCount(0)
  await expect(sentence(page, NOT_CHANGED)).toHaveCount(0)
  await field(page, 'Monthly payment').fill('450')
  await expect(sentence(page, NOT_CHANGED)).toBeVisible()
  await save(page)
  await expect(row(page, 'Car loan')).toContainText('$450 a month at 6%')
  expect(await spending(page)).toEqual([1_920_000])

  await editButton(page, 'Car loan').click()
  await formButton(page, 'Delete loan').click()
  const asked = dialog(page, 'Delete Car loan?')
  await expect(asked).toContainText(DELETE_BODY)
  await asked.getByRole('button', { name: 'Delete loan', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)
  await expect(addButton(page)).toBeFocused()
  expect((await storedPlan(page)).loans).toEqual([])
  expect(await spending(page)).toEqual([1_920_000])
})

const stored = (change: Partial<StoredLoan>) => ({
  id: 'stuck',
  ownerId: '',
  kind: 'other',
  name: 'Old debt',
  balanceCents: 1_000_000,
  annualRate: 0.12,
  paymentCents: 5_000,
  balanceMonth: null,
  ...change,
})

test('warns about a stored loan whose payment does not cover the interest, and projects it as owed', async ({
  context,
  page,
}) => {
  await openPlan(page)
  await reopenWith(page, context, (plan) => ({
    loans: [{ ...stored({}), ownerId: (plan as StoredPlan & { members: { id: string }[] }).members[0]!.id }],
  }))

  await expect(row(page, 'Old debt')).toContainText(STILL_OWED)
  await editButton(page, 'Old debt').click()
  await expect(field(page, 'Monthly payment')).toHaveAccessibleDescription(new RegExp(uncovered('\\$100')))
  await expect(form(page).getByText(/^Paid off|^Still owed/)).toHaveCount(0)
  await field(page, 'Monthly payment').fill('200')
  await expect(sentence(page, uncovered('$100'))).toHaveCount(0)
  await expect(form(page).getByText(/^Paid off in /)).toBeVisible()
  await formButton(page, 'Cancel').click()
  await dialog(page, 'Discard your changes?').getByRole('button', { name: 'Discard changes' }).click()

  await showSide(page, 'Results')
  await expect(sentence(page, 'Your money lasts until age 95.')).toBeVisible()
  await expect(
    sentence(page, 'About $371,000 in cash and investments would be left at age 95. Debts are not in this figure.'),
  ).toBeVisible()
})

test('says that the figures grow too large for a debt that runs away, and still lets it be removed', async ({
  page,
}) => {
  // Young enough that unpaid payments go on growing for almost sixty years.
  await openPlan(page, { ...SAVINGS, birthYear: '1990', cash: '1,000', investments: '0' })
  await add(page, { balance: '100,000', rate: '50', payment: '4,200' })
  await includes(page, 'No')
  await save(page)

  await showSide(page, 'Results')
  await expect(sentence(page, TOO_LARGE)).toBeVisible()
  await showSide(page, 'Plan')
  await expect(row(page, 'Car loan')).toContainText('$100,000 owed')

  await editButton(page, 'Car loan').click()
  await formButton(page, 'Delete loan').click()
  await dialog(page, 'Delete Car loan?').getByRole('button', { name: 'Delete loan', exact: true }).click()
  await showSide(page, 'Results')
  await expect(sentence(page, TOO_LARGE)).toHaveCount(0)
})

test('passes the accessibility and layout checks, empty, with every question open and with a long name', async ({
  context,
  page,
}) => {
  await openPlan(page)
  await expect(sentence(page, EMPTY)).toBeVisible()
  await checkScreen(page)

  const name = 'Honorificabilitudinitatibus'.repeat(3).slice(0, 60)
  await add(page, { name })
  await includes(page, 'Yes')
  await expect(question(page, WOULD_GO)).toBeVisible()
  await press(page)
  await expect(sentence(page, LOWER_OR_NOT)).toBeVisible()
  await checkScreen(page)
  await choose(page, WOULD_GO, 'Lower it to $19,200')
  await save(page)
  await expect(row(page, name)).toContainText(name)
  await checkScreen(page)

  await reopenWith(page, context, (plan) => ({
    expenses: [
      { ...plan.expenses[0]!, name },
      { ...plan.expenses[0]!, id: 'other' },
    ],
  }))
  await add(page, { name })
  await includes(page, 'Yes')
  await field(page, 'Which expense includes it?').selectOption({ label: name })
  await expect(question(page, WOULD_GO)).toBeVisible()
  await checkScreen(page)
})
