import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { CURRENT_DATABASE, otherTab, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'
import { checkScreen, cutOff, openPlan, showSide } from './screens'

type StoredPlan = { schemaVersion: number; accounts: { name: string; type: string }[] }

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!

const section = (page: Page) => page.getByRole('region', { name: 'Accounts' })
const row = (page: Page, name: string) =>
  section(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
const field = (page: Page, label: string) => section(page).locator('form').getByLabel(label, { exact: true })

async function expectLeft(page: Page, amount: string) {
  await showSide(page, 'Results')
  await expect(
    page.getByText(`About ${amount} in cash and investments would be left at age 95.`, { exact: true }),
  ).toBeVisible()
}

test('adds a 401(k) by name, which is saved and projected', async ({ page }) => {
  // Born January 1960, living on $600,000 of savings.
  await openPlan(page)
  await expectLeft(page, '$392,000')
  await showSide(page, 'Plan')

  await section(page).getByRole('button', { name: 'Add account' }).click()
  await expect(field(page, 'Type')).toBeFocused()
  await expect(field(page, 'Type')).toHaveValue('')
  await checkScreen(page)
  await field(page, 'Name').fill('Work plan')
  await field(page, 'Balance').fill('50,000')
  await section(page).getByRole('button', { name: 'Save account' }).click()
  await expect(page.getByText('Choose a type.', { exact: true })).toBeVisible()
  await expect(field(page, 'Type')).toBeFocused()
  await checkScreen(page)

  await field(page, 'Type').selectOption({ label: 'Traditional IRA' })
  await expect(field(page, 'Type')).toHaveAccessibleDescription('A retirement account you open yourself.')
  await field(page, 'Type').selectOption({ label: '401(k)' })
  await expect(field(page, 'Type')).toHaveAccessibleDescription('A retirement plan from a private employer.')
  await section(page).getByRole('button', { name: 'Save account' }).click()

  await expect(row(page, 'Work plan')).toContainText('401(k)')
  await expect(row(page, 'Work plan')).toContainText('$50,000')
  await showSide(page, 'Results')
  await expect(
    page.getByText('About $392,000 in cash and investments would be left at age 95.', { exact: true }),
  ).toHaveCount(0)
  // A non-breaking space keeps "age" and its number together.
  const verdict = await page
    .getByText(/^About \$[\d,]+ in cash and investments would be left at age\s95\.$/)
    .textContent()

  await page.reload()
  await showSide(page, 'Results')
  await expect(page.getByText(verdict!, { exact: true })).toBeVisible()
  await showSide(page, 'Plan')
  await expect(row(page, 'Work plan')).toContainText('401(k)')
  const stored = await storedPlan(page)
  expect(stored.schemaVersion).toBe(2)
  expect(stored.accounts.find((account) => account.name === 'Work plan')!.type).toBe('401k')
})

test('keeps the only cash account a cash account, and says why', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  await section(page).getByRole('button', { name: 'Edit Cash', exact: true }).click()

  await expect(field(page, 'Type')).toHaveValue('cash')
  await expect(field(page, 'Type')).toHaveAccessibleDescription(
    'Your plan needs one cash account to receive your income.',
  )
  await expect(field(page, 'Type').getByRole('option', { name: '401(k)', exact: true })).toBeDisabled()
  await expect(field(page, 'Type').getByRole('option', { name: 'Savings account', exact: true })).toBeEnabled()
  await field(page, 'Type').selectOption({ label: 'Checking account' })
  await section(page).getByRole('button', { name: 'Save account' }).click()
  await expect(row(page, 'Cash')).toContainText('Checking account')
})

test('shows the accounts of an earlier version as types not yet chosen', async ({ context, page }) => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/plan-format-1.json', 'utf8')) as StoredPlan
  const other = await otherTab(context)
  await writePlan(other, fixture, CURRENT_DATABASE)
  await other.close()
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Accounts', includeHidden: true })).toBeAttached()
  await showSide(page, 'Plan')

  await expect(row(page, 'Index fund')).toContainText('Investment account, type not chosen')
  await expect(row(page, 'Index fund')).toContainText('Choose a type')
  await expect(row(page, 'Index fund')).toContainText(
    'Pick the account type when you know it. Some results will need it later.',
  )
  await expect(row(page, 'Cash')).not.toContainText('Choose a type')
  await checkScreen(page)
  await expect(row(page, 'Cash')).toContainText('Cash or other savings')
  // Reading changes nothing that is stored.
  expect((await storedPlan(page)).schemaVersion).toBe(1)
})

const add = (page: Page) => section(page).getByRole('button', { name: 'Add account' })
const save = (page: Page) => section(page).getByRole('button', { name: 'Save account' })
const rates = (page: Page) => section(page).getByRole('button', { name: 'Return and fees' })

test('adds a Roth IRA from its type and a balance alone', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')

  await add(page).click()
  await expect(field(page, 'Name')).toHaveValue('')
  await field(page, 'Type').selectOption({ label: 'Roth IRA' })
  await expect(field(page, 'Name')).toHaveValue('Roth IRA')
  await field(page, 'Balance').fill('7,000')
  await save(page).click()

  await expect(row(page, 'Roth IRA')).toContainText('$7,000')
  await expect(add(page)).toBeFocused()
  expect((await storedPlan(page)).accounts.at(-1)).toMatchObject({ name: 'Roth IRA', type: 'rothIra' })
  await checkScreen(page)
})

test('names a new account after its type until a name is typed', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')

  await add(page).click()
  await field(page, 'Type').selectOption({ label: 'Savings account' })
  await field(page, 'Type').selectOption({ label: 'Roth IRA' })
  await expect(field(page, 'Name')).toHaveValue('Roth IRA')
  await field(page, 'Name').fill('')
  await field(page, 'Type').selectOption({ label: '401(k)' })
  await expect(field(page, 'Name')).toHaveValue('')

  await field(page, 'Balance').fill('1')
  await save(page).click()
  await expect(field(page, 'Name')).toHaveAccessibleDescription('Enter name.')
})

test('opens return and fees to show a wrong fee when a save is refused', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  await add(page).click()
  await field(page, 'Type').selectOption({ label: '401(k)' })
  await field(page, 'Balance').fill('100')
  await expect(rates(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(field(page, 'Yearly fee')).toHaveCount(0)

  await rates(page).click()
  await field(page, 'Yearly fee').fill('11')
  await rates(page).click()
  await expect(field(page, 'Yearly fee')).toHaveCount(0)
  await save(page).click()

  await expect(field(page, 'Yearly fee')).toBeFocused()
  await expect(field(page, 'Yearly fee')).toHaveValue('11')
  await expect(page.getByText('Enter a percentage from 0 to 10.', { exact: true })).toBeVisible()
  await checkScreen(page)

  // Every refused save opens it again.
  await rates(page).click()
  await expect(field(page, 'Yearly fee')).toHaveCount(0)
  await save(page).click()
  await expect(field(page, 'Yearly fee')).toBeFocused()
})

test('says that spending never draws on a 529 once there is one', async ({ page }) => {
  const order = 'Spending comes from cash first, then your other accounts in the order shown.'
  await openPlan(page)
  await showSide(page, 'Plan')
  await expect(section(page).getByText(order, { exact: true })).toBeVisible()

  await add(page).click()
  await field(page, 'Type').selectOption({ label: '529 education savings' })
  await field(page, 'Balance').fill('5,000')
  await save(page).click()

  await expect(section(page).getByText(`${order} A 529 is never used for it.`, { exact: true })).toBeVisible()
  await showSide(page, 'Results')
  await expect(
    page.getByText(/in cash and investments would be left.* 529 savings are not in this figure\.$/),
  ).toBeVisible()
})

test('a full list of accounts says so, and its button can still be reached', async ({ page }) => {
  await openPlan(page)
  const plan = await storedPlan(page)
  const jar = plan.accounts[0]!
  const more = Array.from({ length: 98 }, (_, index) => ({ ...jar, id: `jar-${index}`, name: `Jar ${index + 1}` }))
  await writePlan(page, { ...plan, accounts: [...plan.accounts, ...more] }, CURRENT_DATABASE)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Accounts', includeHidden: true })).toBeAttached()
  await showSide(page, 'Plan')
  await expect(section(page).getByRole('listitem')).toHaveCount(100)

  await expect(add(page)).toBeDisabled()
  await add(page).focus()
  await expect(add(page)).toBeFocused()
  await expect(add(page)).toHaveAccessibleDescription(
    'You have reached the limit of 100 accounts. Delete one to add another.',
  )
  await page.keyboard.press('Enter')
  await expect(section(page).locator('form')).toHaveCount(0)
  await checkScreen(page)
})

test('wraps a long name at 320px and keeps its amount on one line', async ({ page }) => {
  const name = 'Supercalifragilistic'.repeat(3)
  await openPlan(page)
  await showSide(page, 'Plan')
  await add(page).click()
  await field(page, 'Type').selectOption({ label: 'Savings account' })
  await field(page, 'Name').fill(name)
  await field(page, 'Balance').fill('987,654,321,000')
  await save(page).click()
  await page.setViewportSize({ width: 320, height: 640 })
  await showSide(page, 'Plan')

  const lines = (text: string) =>
    row(page, name)
      .getByText(text, { exact: true })
      .evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
      })
  await expect.poll(() => lines(name)).toBeGreaterThan(1)
  expect(await lines('$987,654,321,000')).toBe(1)
  expect(await cutOff(page)).toEqual([])
})
