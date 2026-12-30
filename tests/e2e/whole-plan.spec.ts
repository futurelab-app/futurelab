import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { readBackup } from '../../src/domain/backup'
import type { PlanDoc } from '../../src/domain/plan'
import type { PlanVersion } from '../../src/domain/planVersion'
import { storedRecords, storedVersions } from './database'
import { expect, test } from './fixtures'
import { showSide } from './screens'
import { noShareSheet } from './sharing'
import { answer, submit, type Answers } from './starter'

// Born January 1987, so 40 as the plan starts.
const ANSWERS: Answers = {
  birthMonth: 'January',
  birthYear: '1987',
  retirementAge: '60',
  cash: '20,000',
  investments: '50,000',
  income: '90,000',
  spending: '40,000',
}

const START_OVER = 'Plan restarted from January 2028. The earlier version is kept.'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const dialog = (page: Page) => page.locator('[data-slot="dialog-content"]')
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const table = (page: Page) => page.getByRole('region', { name: /^Year by year/ })

/** A dialog that is still fading has focus guards, which carry the name of the button that opened it. */
const noDialog = (page: Page) =>
  expect(page.locator('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')).toHaveCount(0)

/** The open form of one list, with the ways to fill it in. */
function form(page: Page, list: string) {
  const root = section(page, list).locator('form')
  const field = (label: string) => root.getByLabel(label, { exact: true })
  return {
    fill: (label: string, value: string) => field(label).fill(value),
    select: (label: string, option: string) => field(label).selectOption({ label: option }),
    choose: (name: string | RegExp) => root.getByRole('radio', { name, exact: typeof name === 'string' }).click(),
    press: (name: string) => root.getByRole('button', { name, exact: true }).click(),
    async save(name: string) {
      await root.getByRole('button', { name, exact: true }).click()
      await expect(root).toHaveCount(0)
    },
  }
}

async function start(page: Page, list: string, add: string, type?: string) {
  await section(page, list).getByRole('button', { name: add }).click()
  const open = form(page, list)
  if (type) await open.select('Type', type)
  return open
}

async function addAccounts(page: Page) {
  const work = await start(page, 'Accounts', 'Add account', '401(k)')
  await work.fill('Name', 'Work plan')
  await work.fill('Balance', '40,000')
  await work.choose('A percent of salary')
  await work.fill('Percent of Salary', '10')
  await work.fill('Employer match', '50')
  await work.fill('Up to this percent of salary (optional)', '6')
  await work.save('Save account')

  const roth = await start(page, 'Accounts', 'Add account', 'Roth IRA')
  await roth.fill('Balance', '10,000')
  await roth.choose('A set amount')
  await roth.fill('Amount', '300')
  await roth.select('Frequency', 'Per month')
  await roth.select('Stops when this income ends', 'Salary')
  await roth.save('Save account')

  const school = await start(page, 'Accounts', 'Add account', '529 education savings')
  await school.fill('Name', 'School fund')
  await school.fill('Balance', '5,000')
  await school.save('Save account')
}

async function addPropertyAndLoans(page: Page) {
  const home = await start(page, 'Property', 'Add property', 'Home you live in')
  await home.fill('Name', 'Home')
  await home.fill('Value today', '400,000')
  await home.choose('Follows inflation')
  await home.save('Save property')

  const car = await start(page, 'Property', 'Add property', 'Car or other vehicle')
  await car.fill('Name', 'Car')
  await car.fill('Value today', '30,000')
  await car.choose('Custom rate')
  await car.fill('Change per year', '-15')
  await car.save('Save property')

  const mortgage = await start(page, 'Loans and debts', 'Add loan', 'Mortgage')
  await mortgage.fill('Amount still owed', '300,000')
  await mortgage.fill('Interest rate per year', '6.5')
  await mortgage.fill('Monthly payment', '1,900')
  await mortgage.choose('Yes')
  await mortgage.choose(/^Lower it to /)
  await mortgage.save('Save loan')

  const carLoan = await start(page, 'Loans and debts', 'Add loan', 'Car loan')
  await carLoan.fill('Amount still owed', '20,000')
  await carLoan.fill('Interest rate per year', '6')
  await carLoan.fill('Monthly payment', '400')
  await carLoan.choose('No')
  await carLoan.save('Save loan')
}

async function addBonusAndTax(page: Page) {
  const bonus = await start(page, 'Income', 'Add income')
  await bonus.fill('Name', 'Bonus')
  await bonus.fill('Amount', '5,000')
  await bonus.choose('Other income')
  await bonus.press('Now until retirement')
  await bonus.select('Frequency', 'Per year')
  await bonus.select('When in the year', 'In March')
  await bonus.save('Save income')

  const tax = await start(page, 'Expenses', 'Add expense')
  await tax.fill('Name', 'Property tax')
  await tax.fill('Amount', '4,000')
  await tax.select('Frequency', 'Per year')
  await tax.select('When in the year', 'In December')
  await tax.save('Save expense')
}

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as PlanDoc[])[0]!

/** A restore writes the plan again, so only its revision and the time of that may differ. */
const content = (plan: PlanDoc) => ({ ...plan, revision: 0, changedAt: null })

/** What the results say: the verdict, the first three years and every line of one month. */
async function results(page: Page) {
  await showSide(page, 'Results')
  const verdict = await page.locator('[aria-atomic="true"]').innerText()
  const rows = (await table(page).getByRole('row').allInnerTexts()).slice(1, 4)
  const year = table(page).getByRole('button', { name: /^2027 / })
  await year.click()
  await button(page, 'Details for Mar 2027').click()
  const month = await dialog(page).innerText()
  await button(page, 'Close breakdown').click()
  await noDialog(page)
  await year.click()
  await showSide(page, 'Plan')
  return { verdict, rows, month }
}

test('one whole plan survives backup, deletion, restore and restart', async ({ page }) => {
  test.slow()
  // A device that shares no files, so that a touch screen downloads too.
  await noShareSheet(page)
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await answer(page, ANSWERS)
  await submit(page)

  await showSide(page, 'Plan')
  await addAccounts(page)
  await addPropertyAndLoans(page)
  await addBonusAndTax(page)
  await page.getByLabel('Amount to keep in cash', { exact: true }).fill('15,000')
  await page.getByLabel('Amount to keep in cash', { exact: true }).blur()
  await expect.poll(async () => (await storedPlan(page)).cashToKeep.value).toBe(1_500_000)

  await showSide(page, 'Results')
  await page.getByRole('radio', { name: 'Put it in an account', exact: true }).click()
  await page.getByRole('combobox', { name: 'Account', exact: true }).selectOption({ label: 'Investments' })
  await button(page, 'Save choice').click()
  await expect(button(page, 'Save choice')).toHaveCount(0)

  const entered = await storedPlan(page)
  expect(entered.accounts.map(({ name }) => name)).toEqual([
    'Cash',
    'Investments',
    'Work plan',
    'Roth IRA',
    'School fund',
  ])
  expect(entered.contributions.map(({ from, match }) => [from, match])).toEqual([
    ['paycheck', { rate: 0.5, upToShare: 0.06 }],
    ['leftover', null],
  ])
  expect(entered.leftover).toEqual({ to: 'account', accountId: entered.accounts[1]!.id })
  expect(entered.properties.map(({ name, change }) => [name, change])).toEqual([
    ['Home', { kind: 'inflation' }],
    ['Car', { kind: 'custom', rate: -0.15 }],
  ])
  expect(entered.loans.map(({ kind, paymentCents }) => [kind, paymentCents])).toEqual([
    ['mortgage', 190_000],
    ['auto', 40_000],
  ])
  // $40,000 a year, less the twelve payments of the mortgage.
  expect(entered.expenses.map(({ name, amountCents, payMonth }) => [name, amountCents, payMonth])).toEqual([
    ['Living expenses', 1_720_000, null],
    ['Property tax', 400_000, 12],
  ])
  expect(entered.incomes.map(({ name, payMonth }) => [name, payMonth])).toEqual([
    ['Salary', null],
    ['Bonus', 3],
  ])

  const noted = await results(page)
  expect(noted.rows).toHaveLength(3)

  await button(page, 'Settings').click()
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save a full backup').click()])
  const file = await readFile(await download.path(), 'utf8')
  expect(readBackup(file).ok).toBe(true)

  await button(page, 'Delete all FutureLab data').click()
  await button(page, 'Delete all data').click()
  await expect(page.getByLabel('Birth month')).toBeVisible()
  await noDialog(page)

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(file) })
  await button(page, 'Restore this backup').click()
  await noDialog(page)
  await expect(sentence(page, 'Backup restored.')).toBeVisible()

  expect(content(await storedPlan(page))).toEqual(content(entered))
  expect(await results(page)).toEqual(noted)

  // A year later.
  await page.clock.setFixedTime(new Date('2028-01-15T12:00:00'))
  await page.reload()
  await showSide(page, 'Plan')
  await button(page, 'Update balances').click()
  const balances: [string, string][] = [
    ['Cash', '18,000'],
    ['Investments', '75,000'],
    ['Work plan', '55,000'],
    ['Roth IRA', '14,000'],
    ['School fund', '5,500'],
    ['Home', '410,000'],
    ['Car', '25,500'],
    ['Mortgage', '296,000'],
    ['Car loan', '16,000'],
  ]
  for (const [name, value] of balances) {
    await dialog(page).getByRole('textbox', { name, exact: true }).fill(value)
  }
  await button(page, 'Review changes').click()
  await button(page, 'Restart the plan from January 2028').click()
  await noDialog(page)

  await expect(sentence(page, START_OVER)).toBeVisible()
  const restarted = await storedPlan(page)
  expect(restarted.startMonth).toBe('2028-01')
  expect(restarted.accounts.map(({ openingCents }) => openingCents)).toEqual([
    1_800_000, 7_500_000, 5_500_000, 1_400_000, 550_000,
  ])
  const kept = (await storedVersions(page)) as PlanVersion[]
  expect(kept.map(({ reason }) => reason)).toContain('restart')

  await button(page, 'Undo').click()
  await expect(sentence(page, START_OVER)).toHaveCount(0)

  expect(content(await storedPlan(page))).toEqual(content(entered))
  await showSide(page, 'Plan')
  await expect(button(page, 'Update balances')).toBeEnabled()
  expect(await results(page)).toEqual(noted)
})
