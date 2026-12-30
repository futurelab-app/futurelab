import type { BrowserContext, Locator, Page } from '@playwright/test'
import type { PlanDoc } from '../../src/domain/plan'
import { NEWER_FORMAT } from './database'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'

/** A plan with every kind of money, saving from pay into the 401(k) with a match, and leftover cash invested. */
function savingFinances(): PlanDoc {
  const plan = fullFinances()
  const incomeId = plan.incomes[0]!.id
  const brokerage = plan.accounts[1]!.id

  return {
    ...plan,
    contributions: [
      {
        id: 'work-saving',
        accountId: 'work',
        from: 'paycheck',
        incomeId,
        amount: { kind: 'percent', share: 0.1 },
        match: { rate: 0.5, upToShare: 0.06 },
      },
    ],
    leftover: { to: 'account', accountId: brokerage },
  }
}

async function open(page: Page, context: BrowserContext, plan: object = savingFinances()) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await openStored(page, context, plan)
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const details = (page: Page, row: string) => button(page, `Details for ${row}`)
const expand = (page: Page, year: number) => page.getByRole('button', { name: new RegExp(`^${year} `) }).click()
// Not by role alone: the offline notice is a dialog too.
const dialog = (page: Page) => page.locator('[data-slot="dialog-content"]')
const title = (page: Page) => dialog(page).getByRole('heading', { level: 2 })
const part = (page: Page, name: string) => dialog(page).getByRole('region', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

/** The cents of each line, read from the screen. */
async function amounts(lines: Locator): Promise<number[]> {
  const texts = await lines.locator('span:last-child').allTextContents()
  return texts.map((text) => (text.startsWith('−') ? -1 : 1) * Number(text.replace(/\D/g, '')))
}

/** The lines between the first and the last take the first to the last, to the cent. */
function expectToAddUp(cents: number[], what: string) {
  const [start, ...movements] = cents
  const end = movements.pop()!
  expect(
    movements.reduce((sum, value) => sum + value, start!),
    what,
  ).toBe(end)
}

async function expectEveryBlockToAddUp(page: Page) {
  const netWorth = await amounts(part(page, 'Net worth').locator('li:not(:has(ul))'))
  expect(netWorth.length).toBeGreaterThan(2)
  expectToAddUp(netWorth, 'Net worth')

  const blocks = part(page, 'Balances one by one').getByRole('group')
  // Three accounts, the home and the mortgage.
  await expect(blocks).toHaveCount(5)
  for (const block of await blocks.all()) {
    expectToAddUp(await amounts(block.locator('li')), (await block.getByRole('heading').textContent())!)
  }
}

for (const dollars of ["Today's dollars", 'Future dollars']) {
  test(`adds up every block of a month and of a year, in ${dollars.toLowerCase()}`, async ({ page, context }) => {
    await open(page, context)
    await button(page, dollars).click()

    await details(page, '2027').click()
    await expect(title(page)).toHaveText('2027')
    await expect(sentence(page, `age 40 · Before tax · ${dollars}`)).toBeVisible()
    await expectEveryBlockToAddUp(page)
    await expect(sentence(page, 'Inflation and rounding').first()).toBeVisible({
      visible: dollars === "Today's dollars",
    })
    await button(page, 'Close breakdown').click()
    await expect(dialog(page)).toHaveCount(0)

    await expand(page, 2027)
    await details(page, 'Mar 2027').click()
    await expect(title(page)).toHaveText('March 2027')
    await expect(sentence(page, `age 40 · Before tax · ${dollars}`)).toBeVisible()
    await expectEveryBlockToAddUp(page)
  })
}

test('names each movement, says before tax, and changes its figures with the dollar switch', async ({
  page,
  context,
}) => {
  await open(page, context)
  await expand(page, 2028)
  const salary = async () => (await amounts(part(page, 'Net worth').locator('li:not(:has(ul))')))[1]!

  await details(page, 'Jan 2028').click()
  for (const name of ['Net worth', 'Moved between your accounts', 'Balances one by one']) {
    await expect(part(page, name)).toBeVisible()
  }
  await expect(sentence(page, 'Taxes are not modeled yet. They will make this look worse.')).toBeVisible()
  await expect(sentence(page, 'This does not change net worth.')).toBeVisible()
  await expect(part(page, 'Net worth')).toContainText('Employer adds (Work plan)')
  await expect(part(page, 'Net worth')).toContainText('Interest on Mortgage')
  await expect(part(page, 'Moved between your accounts')).toContainText('You add to Work plan')
  await expect(part(page, 'Moved between your accounts')).toContainText('Paid off on Mortgage')
  const inTodays = await salary()
  await page.keyboard.press('Escape')

  await button(page, 'Future dollars').click()
  await details(page, 'Jan 2028').click()
  await expect(sentence(page, 'age 41 · Before tax · Future dollars')).toBeVisible()
  expect(await salary()).toBeGreaterThan(inTodays)
})

test('steps through months across the end of a year, and returns focus to the row last shown', async ({
  page,
  context,
}) => {
  await open(page, context)
  await expand(page, 2027)

  await details(page, 'Dec 2027').focus()
  await page.keyboard.press('Enter')
  await expect(title(page)).toBeFocused()
  await expect(title(page)).toHaveAttribute('aria-live', 'polite')

  await button(page, 'Next month').click()
  await expect(title(page)).toHaveText('January 2028')
  await button(page, 'Previous month').click()
  await expect(title(page)).toHaveText('December 2027')
  await button(page, 'Next month').click()
  await page.keyboard.press('Escape')

  await expect(dialog(page)).toHaveCount(0)
  await expect(details(page, 'Jan 2028')).toBeFocused()
  await expect(details(page, 'Jan 2028')).toBeInViewport()
})

test('returns focus to the button that opened it', async ({ page, context }) => {
  await open(page, context)

  await details(page, '2030').click()
  await button(page, 'Close breakdown').click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(details(page, '2030')).toBeFocused()
})

test('brings a year far down the table into view after stepping to it', async ({ page, context }) => {
  await open(page, context)
  await details(page, '2027').click()
  for (let press = 0; press < 25; press++) await button(page, 'Next year').click()

  await expect(title(page)).toHaveText('2052')
  await button(page, 'Close breakdown').click()

  await expect(details(page, '2052')).toBeFocused()
  await expect(details(page, '2052')).toBeInViewport()
})

test('stops at the first and the last month and year of the plan', async ({ page, context }) => {
  await open(page, context)

  await details(page, '2027').click()
  await expect(button(page, 'Previous year')).toBeDisabled()
  await expect(button(page, 'Next year')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expand(page, 2027)
  await details(page, 'Jan 2027').click()
  await expect(button(page, 'Previous month')).toBeDisabled()
  await expect(button(page, 'Next month')).toBeEnabled()
  await page.keyboard.press('Escape')

  // Born January 1987, so the plan ends with December 2081.
  await details(page, '2081').click()
  await expect(button(page, 'Next year')).toBeDisabled()
  await expect(button(page, 'Previous year')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expand(page, 2081)
  await details(page, 'Nov 2081').click()
  await button(page, 'Next month').focus()
  await page.keyboard.press('Enter')

  await expect(title(page)).toHaveText('December 2081')
  // The button that just stopped keeps the focus, so it is not lost to the page.
  await expect(button(page, 'Next month')).toBeDisabled()
  await expect(button(page, 'Next month')).toBeFocused()
})

test('opens for a plan of a newer format, which is read-only', async ({ page, context }) => {
  await open(page, context, { ...savingFinances(), schemaVersion: NEWER_FORMAT })
  await expect(page.getByRole('alert').getByText('This plan was saved by a newer version')).toBeVisible()

  await details(page, '2027').click()

  await expect(title(page)).toHaveText('2027')
  await expectEveryBlockToAddUp(page)
})

test('closes when a change in another tab leaves no projection', async ({ page, context }) => {
  await open(page, context)
  await details(page, '2027').click()
  await expect(dialog(page)).toBeVisible()

  const other = await context.newPage()
  await other.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await other.goto('./')
  await showSide(other, 'Plan')
  const investmentReturn = other.getByLabel('Investment return per year', { exact: true })
  await investmentReturn.fill('50')
  await investmentReturn.blur()

  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText(
    'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.',
  )
})

for (const { width, height } of [
  { width: 1280, height: 800 },
  { width: 320, height: 640 },
]) {
  test(`passes the screen checks open, ${width}px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height })
    await open(page, context)

    await details(page, '2027').click()
    await expect(title(page)).toBeFocused()
    await checkScreen(page)

    // The buttons at the foot are reached by scrolling, and no line is left out on the way.
    await button(page, 'Close breakdown').scrollIntoViewIfNeeded()
    await expect(button(page, 'Close breakdown')).toBeInViewport()
    await checkScreen(page)
  })
}
