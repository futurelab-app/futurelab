import type { Page } from '@playwright/test'
import { storedRecords } from './database'
import { expect, test } from './fixtures'
import { checkScreen, cutOff, openPlan, showSide } from './screens'
import { ANSWERS, type Answers } from './starter'

// Born January 1990, so the salary runs for decades. $120,000 a year is $10,000 a month.
const SALARIED: Answers = {
  ...ANSWERS,
  birthYear: '1990',
  retirementAge: '65',
  income: '120,000',
  spending: '60,000',
}

const BOTH = 'About $1,000 a month from you and $500 from your employer.'
const PAY_LINE = 'Comes out of your pay before spending.'
const LEFT_LINE = 'Uses only what is left after spending. It is never taken from your savings.'
const NO_SALARY = 'Add a salary under Income first.'
const LIMITS = 'FutureLab does not check yearly contribution limits.'
const DIFFER = 'Check your plan documents. Employer plans differ.'
const PERCENT_RANGE = 'Enter a percentage from 0 to 100.'
const MATCH_RANGE = 'Enter a percentage from 0 to 200.'
const REMOVES = 'Savings from pay and the employer match do not apply to this type. Saving removes them.'
const REMOVES_MATCH = 'The employer match does not apply to this type. Saving removes it.'

type StoredSaving = {
  accountId: string
  from: string
  incomeId: string | null
  amount: Record<string, unknown>
  match: { rate: number; upToShare: number | null } | null
}
type StoredPlan = { accounts: { id: string; name: string; type: string }[]; contributions: StoredSaving[] }

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!

/** The stored saving of the account with this name, or undefined. */
async function storedSaving(page: Page, name: string) {
  const plan = await storedPlan(page)
  const account = plan.accounts.find((each) => each.name === name)!
  return plan.contributions.find((each) => each.accountId === account.id)
}

const section = (page: Page) => page.getByRole('region', { name: 'Accounts' })
const form = (page: Page) => section(page).locator('form')
const field = (page: Page, label: string) => form(page).getByLabel(label, { exact: true })
const radio = (page: Page, name: string) => form(page).getByRole('radio', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const row = (page: Page, name: string) =>
  section(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
const edit = (page: Page, name: string) => section(page).getByRole('button', { name: `Edit ${name}`, exact: true })

async function open(page: Page, answers: Answers = SALARIED) {
  await openPlan(page, answers)
  await showSide(page, 'Plan')
}

/** Opens a new account of a type with its balance, and leaves the form open. */
async function start(page: Page, type: string, balance = '10,000') {
  await section(page).getByRole('button', { name: 'Add account' }).click()
  await field(page, 'Type').selectOption({ label: type })
  await field(page, 'Balance').fill(balance)
}

const press = (page: Page) => form(page).getByRole('button', { name: 'Save account', exact: true }).click()

async function save(page: Page) {
  await press(page)
  await expect(form(page)).toHaveCount(0)
}

/** A figure of a month in the table, found by the column's title. */
async function expectMonth(page: Page, month: string, column: string, amount: string) {
  const table = page.getByRole('region', { name: /^Year by year/ })
  const titles = await table.getByRole('columnheader').allTextContents()
  expect(titles).toContain(column)
  await expect(
    table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: month, exact: true }) })
      .getByRole('cell')
      // The first column names the row and is not a cell.
      .nth(titles.indexOf(column) - 1),
  ).toHaveText(amount)
}

async function openYear(page: Page) {
  await showSide(page, 'Results')
  await page.getByRole('button', { name: /^2027/ }).click()
}

test('enters 10% of salary into a 401(k) with an employer who matches half', async ({ page }) => {
  await open(page)

  await start(page, '401(k)')
  await expect(radio(page, 'Nothing')).toBeChecked()
  await radio(page, 'A percent of salary').click()
  await field(page, 'Percent of Salary').fill('10')
  await field(page, 'Employer match').fill('50')
  await expect(sentence(page, BOTH)).toBeVisible()
  await expect(sentence(page, PAY_LINE)).toBeVisible()
  await expect(sentence(page, LIMITS)).toBeVisible()
  await expect(sentence(page, DIFFER)).toBeVisible()
  await save(page)

  const agree = async () => {
    await expect(row(page, '401(k)')).toContainText('You add 10% of salary')
    await expect(row(page, '401(k)')).toContainText('Employer adds 50% of that')
    await openYear(page)
    await expectMonth(page, 'Jan 2027', 'You saved', '$1,000')
    await expectMonth(page, 'Jan 2027', 'Employer adds', '$500')
  }
  await agree()

  await page.reload()
  await showSide(page, 'Plan')
  await agree()
  expect(await storedSaving(page, '401(k)')).toMatchObject({
    from: 'paycheck',
    amount: { kind: 'percent', share: 0.1 },
    match: { rate: 0.5, upToShare: null },
  })

  await showSide(page, 'Plan')
  await edit(page, '401(k)').click()
  await expect(radio(page, 'A percent of salary')).toBeChecked()
  await expect(field(page, 'Percent of Salary')).toHaveValue('10')
  await expect(field(page, 'Employer match')).toHaveValue('50')
  await expect(field(page, 'Up to this percent of salary (optional)')).toHaveValue('')
  await field(page, 'Up to this percent of salary (optional)').fill('6')
  await expect(sentence(page, 'About $1,000 a month from you and $300 from your employer.')).toBeVisible()

  await radio(page, 'Nothing').click()
  await expect(sentence(page, LIMITS)).toHaveCount(0)
  await save(page)
  await expect(row(page, '401(k)')).not.toContainText('You add')
  expect(await storedSaving(page, '401(k)')).toBeUndefined()
})

test('accepts 0 to 100 percent saved, and a match of 0 to 200 percent', async ({ page }) => {
  await open(page)
  await start(page, '401(k)')
  await radio(page, 'A percent of salary').click()
  const share = field(page, 'Percent of Salary')
  const match = field(page, 'Employer match')
  const upTo = field(page, 'Up to this percent of salary (optional)')

  await share.fill('100.01')
  await match.fill('200.01')
  await expect(upTo).toBeVisible()
  await upTo.fill('100.01')
  await press(page)
  await expect(share).toBeFocused()
  await expect(share).toHaveAccessibleDescription(PERCENT_RANGE)
  await expect(match).toHaveAccessibleDescription(new RegExp(MATCH_RANGE.replaceAll('.', '\\.')))
  await expect(upTo).toHaveAccessibleDescription(new RegExp(PERCENT_RANGE.replaceAll('.', '\\.')))
  await checkScreen(page)

  await share.fill('100')
  await match.fill('200')
  await upTo.fill('100')
  await expect(sentence(page, 'About $10,000 a month from you and $20,000 from your employer.')).toBeVisible()
  await save(page)
  expect((await storedSaving(page, '401(k)'))!.match).toEqual({ rate: 2, upToShare: 1 })

  await edit(page, '401(k)').click()
  await share.fill('0')
  await match.fill('0')
  await expect(upTo).toHaveValue('100')
  await save(page)
  expect(await storedSaving(page, '401(k)')).toMatchObject({ amount: { kind: 'percent', share: 0 }, match: null })
})

test('refuses a set amount from pay that is more than the salary pays', async ({ page }) => {
  await open(page)
  await start(page, '401(k)')
  await radio(page, 'A set amount').click()
  await field(page, 'Amount').fill('10,000.01')
  await press(page)
  await expect(field(page, 'Amount')).toBeFocused()
  await expect(field(page, 'Amount')).toHaveAccessibleDescription('This is more than Salary pays.')

  await field(page, 'Amount').fill('10,000')
  await save(page)
  await expect(row(page, '401(k)')).toContainText('You add $10,000 a month')
})

test('saves into a brokerage account from the paycheck when that is chosen', async ({ page }) => {
  // Spending takes the whole salary, so nothing is ever left over.
  await open(page, { ...SALARIED, income: '24,000', spending: '24,000' })
  await start(page, 'Brokerage account')
  await radio(page, 'A set amount').click()
  await expect(radio(page, 'From what is left after spending')).toBeChecked()
  await expect(radio(page, 'Out of my paycheck')).not.toBeChecked()
  await expect(sentence(page, LEFT_LINE)).toBeVisible()
  await expect(field(page, 'Stops when this income ends')).toHaveValue(/.+/)
  await expect(field(page, 'Stops when this income ends').getByRole('option')).toHaveText([
    'Salary',
    'Never, as long as money is left over',
  ])
  await expect(field(page, 'Employer match')).toHaveCount(0)

  await radio(page, 'Out of my paycheck').click()
  await expect(sentence(page, PAY_LINE)).toBeVisible()
  await expect(field(page, 'Stops when this income ends')).toHaveCount(0)
  await expect(field(page, 'Employer match')).toHaveCount(0)
  await field(page, 'Amount').fill('500')
  await expect(sentence(page, 'About $500 a month from you.')).toBeVisible()
  await save(page)

  await expect(row(page, 'Brokerage account')).toContainText('You add $500 a month')
  expect(await storedSaving(page, 'Brokerage account')).toMatchObject({ from: 'paycheck', match: null })
  await openYear(page)
  await expectMonth(page, 'Jan 2027', 'You saved', '$500')
})

test('says why pay choices are off without a salary', async ({ page }) => {
  await open(page, { ...SALARIED, income: '0' })
  await start(page, '401(k)')
  await expect(sentence(page, NO_SALARY)).toBeVisible()
  for (const name of ['A percent of salary', 'A set amount']) {
    await expect(radio(page, name)).toBeDisabled()
    await expect(radio(page, name)).toHaveAccessibleDescription(NO_SALARY)
  }
  await checkScreen(page)

  // A type that can also save what is left over offers that, without a salary.
  await field(page, 'Type').selectOption({ label: 'Health savings account (HSA)' })
  await expect(radio(page, 'A percent of salary')).toBeDisabled()
  await radio(page, 'A set amount').click()
  await expect(radio(page, 'From what is left after spending')).toBeChecked()
  await expect(radio(page, 'Out of my paycheck')).toBeDisabled()
  await expect(field(page, 'Stops when this income ends')).toHaveValue('never')
  await field(page, 'Amount').fill('6,000')
  await field(page, 'Frequency').selectOption({ label: 'Per year' })
  await expect(sentence(page, 'About $500 a month from you.')).toBeVisible()
  await checkScreen(page)
  await save(page)
  await expect(row(page, 'Health savings account (HSA)')).toContainText('You add $6,000 a year')
  expect(await storedSaving(page, 'Health savings account (HSA)')).toMatchObject({ from: 'leftover', incomeId: null })
})

test('adds nothing to the account the pay arrives in', async ({ page }) => {
  await open(page)
  await edit(page, 'Cash').click()

  await expect(sentence(page, 'Your pay arrives here, so there is nothing to add.')).toBeVisible()
  await expect(radio(page, 'Nothing')).toHaveCount(0)
  await checkScreen(page)
})

test('removes a saving from pay when the type no longer takes one', async ({ page }) => {
  await open(page)
  await start(page, '401(k)')
  await radio(page, 'A percent of salary').click()
  await field(page, 'Percent of Salary').fill('10')
  await field(page, 'Employer match').fill('50')
  await save(page)

  await edit(page, '401(k)').click()
  await expect(sentence(page, REMOVES)).toHaveCount(0)
  await field(page, 'Type').selectOption({ label: 'Savings account' })
  await expect(sentence(page, REMOVES)).toBeVisible()
  await expect(radio(page, 'Nothing')).toBeChecked()
  await checkScreen(page)

  // Going back brings the answers back.
  await field(page, 'Type').selectOption({ label: '401(k)' })
  await expect(sentence(page, REMOVES)).toHaveCount(0)
  await expect(field(page, 'Percent of Salary')).toHaveValue('10')
  await expect(field(page, 'Employer match')).toHaveValue('50')

  // A type that takes a saving from pay but no match keeps the saving.
  await field(page, 'Type').selectOption({ label: 'Traditional IRA' })
  await expect(sentence(page, REMOVES_MATCH)).toBeVisible()
  await expect(sentence(page, REMOVES)).toHaveCount(0)
  await expect(radio(page, 'Out of my paycheck')).toBeChecked()
  await expect(field(page, 'Employer match')).toHaveCount(0)

  await field(page, 'Type').selectOption({ label: 'Savings account' })
  await save(page)
  expect(await storedSaving(page, '401(k)')).toBeUndefined()
})

test('asks which salary when there are two, and keeps every field within the screen', async ({ page }) => {
  await open(page)
  const income = page.getByRole('region', { name: 'Income', exact: true })
  await income.getByRole('button', { name: 'Add income' }).click()
  await income.locator('form').getByLabel('Name', { exact: true }).fill('Second job')
  await income.locator('form').getByLabel('Amount', { exact: true }).fill('2,000')
  await income.getByRole('button', { name: 'Save income' }).click()
  await expect(income.locator('form')).toHaveCount(0)

  await start(page, '401(k)')
  await radio(page, 'A percent of salary').click()
  await expect(field(page, 'Which salary')).toHaveAccessibleDescription('Stops when this salary ends.')
  await expect(field(page, 'Which salary').getByRole('option')).toHaveText(['Salary', 'Second job'])
  await field(page, 'Which salary').selectOption({ label: 'Second job' })
  await field(page, 'Percent of salary').fill('10')
  await field(page, 'Employer match').fill('50')
  await field(page, 'Up to this percent of salary (optional)').fill('6')
  await form(page).getByRole('button', { name: 'Return and fees' }).click()
  await expect(sentence(page, 'About $200 a month from you and $60 from your employer.')).toBeVisible()
  await checkScreen(page)

  await radio(page, 'A set amount').click()
  await radio(page, 'Custom rate').click()
  await field(page, 'Amount').fill('100')
  await field(page, 'Growth rate per year').fill('3')
  await expect(field(page, 'Which salary')).toBeVisible()
  await checkScreen(page)

  await field(page, 'Type').selectOption({ label: 'Brokerage account' })
  await radio(page, 'From what is left after spending').click()
  await expect(field(page, 'Which salary')).toHaveCount(0)
  await expect(field(page, 'Stops when this income ends').getByRole('option')).toHaveText([
    'Salary',
    'Second job',
    'Never, as long as money is left over',
  ])
  await checkScreen(page)
  await field(page, 'Stops when this income ends').selectOption({ label: 'Never, as long as money is left over' })
  await save(page)
  expect(await storedSaving(page, 'Brokerage account')).toMatchObject({
    from: 'leftover',
    incomeId: null,
    amount: { kind: 'amount', cents: 10_000, frequency: 'monthly', growth: { kind: 'custom', rate: 0.03 } },
  })
})

test('counts one match over a 401(k) and a Roth 401(k), and says so on both', async ({ page }) => {
  await open(page)
  await start(page, '401(k)')
  await radio(page, 'A percent of salary').click()
  await field(page, 'Percent of Salary').fill('10')
  await field(page, 'Employer match').fill('50')
  await field(page, 'Up to this percent of salary (optional)').fill('8')
  await expect(sentence(page, 'About $1,000 a month from you and $400 from your employer.')).toBeVisible()
  await expect(form(page).getByText(/counts/)).toHaveCount(0)
  await save(page)

  await start(page, 'Roth 401(k)')
  await radio(page, 'A percent of salary').click()
  await field(page, 'Percent of Salary').fill('4')
  await expect(
    sentence(
      page,
      'Your saving here already counts toward the match on 401(k). Leave blank unless your employer matches this account separately.',
    ),
  ).toBeVisible()
  // With a match of its own as well, each counts only its own.
  await field(page, 'Employer match').fill('50')
  await expect(sentence(page, "Each match counts only its own account's saving.")).toBeVisible()
  await checkScreen(page)
  await field(page, 'Employer match').fill('')
  await save(page)
  await expect(row(page, 'Roth 401(k)')).toContainText('Counted in the match on 401(k)')
  await expect(row(page, '401(k)')).not.toContainText('Counted in the match on')

  await edit(page, '401(k)').click()
  await field(page, 'Percent of Salary').fill('6')
  await expect(
    sentence(page, 'This match also counts what you save from Salary into Roth 401(k). Enter it on one account only.'),
  ).toBeVisible()
  // The same as for 10% in the one account.
  await expect(sentence(page, 'About $600 a month from you and $400 from your employer.')).toBeVisible()
  await checkScreen(page)
  await save(page)

  await openYear(page)
  await expectMonth(page, 'Jan 2027', 'You saved', '$1,000')
  await expectMonth(page, 'Jan 2027', 'Employer adds', '$400')
})

test('asks for the salary again once the one a saving stops with is deleted', async ({ page }) => {
  await open(page)
  const income = page.getByRole('region', { name: 'Income', exact: true })
  const addIncome = async (name: string, amount: string) => {
    await income.getByRole('button', { name: 'Add income' }).click()
    await income.locator('form').getByLabel('Name', { exact: true }).fill(name)
    await income.locator('form').getByLabel('Amount', { exact: true }).fill(amount)
    await income.getByRole('button', { name: 'Save income' }).click()
    await expect(income.locator('form')).toHaveCount(0)
  }
  await start(page, '401(k)')
  await radio(page, 'A percent of salary').click()
  await field(page, 'Percent of Salary').fill('10')
  await save(page)
  await addIncome('Second job', '2,000')

  await income.getByRole('button', { name: 'Edit Salary', exact: true }).click()
  await income.getByRole('button', { name: 'Delete income' }).click()
  const asked = page.getByRole('alertdialog', { name: 'Delete Salary?' })
  await expect(asked).toContainText('Savings that stop with Salary will no longer be counted: 401(k).')
  await asked.getByRole('button', { name: 'Delete income', exact: true }).click()
  await expect(row(page, '401(k)')).toContainText('Not counted: choose the income again.')

  // The other salary does not take its place by itself.
  await edit(page, '401(k)').click()
  await expect(field(page, 'Which salary')).toHaveValue('')
  await press(page)
  await expect(field(page, 'Which salary')).toBeFocused()
  await expect(field(page, 'Which salary')).toHaveAccessibleDescription(/Choose a salary\./)
  await checkScreen(page)
  await field(page, 'Which salary').selectOption({ label: 'Second job' })
  await save(page)
  await expect(row(page, '401(k)')).toContainText('You add 10% of salary')
})

test('wraps long names in the questions, the rows and the delete question at 320px', async ({ page }) => {
  const salary = 'Supercalifragilistic'.repeat(3)
  await open(page)
  const income = page.getByRole('region', { name: 'Income', exact: true })
  await income.getByRole('button', { name: 'Edit Salary', exact: true }).click()
  await income.locator('form').getByLabel('Name', { exact: true }).fill(salary)
  await income.getByRole('button', { name: 'Save income' }).click()
  await expect(income.locator('form')).toHaveCount(0)
  const name = 'Pneumonoultramicroscopic'.repeat(2)
  await page.setViewportSize({ width: 320, height: 640 })
  await showSide(page, 'Plan')

  await start(page, '401(k)')
  await field(page, 'Name').fill(name)
  await radio(page, 'A percent of salary').click()
  await field(page, `Percent of ${salary}`).fill('10')
  await field(page, 'Employer match').fill('50')
  await expect(sentence(page, BOTH)).toBeVisible()
  expect(await cutOff(page)).toEqual([])
  await radio(page, 'A set amount').click()
  await field(page, 'Amount').fill('1,000,000')
  await press(page)
  await expect(field(page, 'Amount')).toHaveAccessibleDescription(`This is more than ${salary} pays.`)
  expect(await cutOff(page)).toEqual([])
  await field(page, 'Amount').fill('500')
  await save(page)
  await expect(row(page, name)).toContainText('You add $500 a month')
  expect(await cutOff(page)).toEqual([])

  await income.getByRole('button', { name: `Edit ${salary}`, exact: true }).click()
  await income.getByRole('button', { name: 'Delete income' }).click()
  const asked = page.getByRole('alertdialog', { name: `Delete ${salary}?` })
  await expect(asked).toContainText(`will no longer be counted: ${name}.`)
  expect(await cutOff(page)).toEqual([])
  expect(await asked.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})
