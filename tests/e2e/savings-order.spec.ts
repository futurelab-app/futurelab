import type { BrowserContext, Page } from '@playwright/test'
import { createStarterPlan, type Contribution, type PlanDoc } from '../../src/domain/plan'
import { storedRecords } from './database'
import { openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'

const monthly = (accountId: string, dollars: number): Contribution => ({
  id: `to-${accountId}`,
  accountId,
  from: 'leftover',
  incomeId: null,
  amount: { kind: 'amount', cents: dollars * 100, frequency: 'monthly', growth: { kind: 'none' } },
  match: null,
})

/** $2,000 a month is left of the pay, and prices stay still, so $10,000 of cash never needs refilling. */
function twoSavings(contributions?: Contribution[]): PlanDoc {
  let count = 0
  const plan = createStarterPlan(
    {
      birthMonth: '1987-01',
      retirementAge: 65,
      cashCents: 1_000_000,
      investmentCents: 0,
      yearlyIncomeCents: 6_000_000,
      yearlySpendingCents: 3_600_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
  const [cash, other] = plan.accounts
  return {
    ...plan,
    accounts: [
      cash!,
      { ...other!, id: 'ira', type: 'traditionalIra', name: 'IRA' },
      { ...other!, id: 'broker', type: 'brokerage', name: 'Brokerage' },
    ],
    contributions: contributions ?? [monthly('ira', 1_500), monthly('broker', 1_500)],
    assumptions: { ...plan.assumptions, inflation: { value: 0, source: 'entered' } },
  }
}

async function open(page: Page, context: BrowserContext, plan: PlanDoc = twoSavings()) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await openStored(page, context, plan)
}

const order = (page: Page) => page.getByRole('region', { name: 'Savings order', exact: true })
const heading = (page: Page) => page.getByRole('heading', { name: 'Savings order', exact: true })
const items = (page: Page) => order(page).locator('ol > li')
const move = (page: Page, name: string, direction: 'up' | 'down') =>
  order(page).getByRole('button', { name: `Move ${name} ${direction}`, exact: true })
const keep = (page: Page) => order(page).getByLabel('Amount to keep in cash', { exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const stored = async (page: Page) => (JSON.parse(await storedRecords(page)) as PlanDoc[])[0]!
// Safari moves to buttons with Option and Tab.
const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

/** What the breakdown of 2027 says was added to each account. */
async function expectAdded(page: Page, ira: string, brokerage: string) {
  await showSide(page, 'Results')
  await page.getByRole('button', { name: 'Details for 2027', exact: true }).click()
  const moved = page
    .locator('[data-slot="dialog-content"]')
    .getByRole('region', { name: 'Moved between your accounts', exact: true })
    .getByRole('listitem')
  await expect(moved.filter({ hasText: 'You add to IRA' })).toHaveText(`You add to IRA${ira}`)
  await expect(moved.filter({ hasText: 'You add to Brokerage' })).toHaveText(`You add to Brokerage${brokerage}`)
  await page.getByRole('button', { name: 'Close breakdown', exact: true }).click()
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0)
}

test('moves the second saving up by keyboard, which swaps what the two accounts get, also after a reload', async ({
  page,
  context,
  browserName,
}) => {
  await open(page, context)
  await expectAdded(page, '$18,000.00', '$6,000.00')
  await showSide(page, 'Plan')
  await expect(items(page)).toHaveText([/^Amount to keep in cash/, 'IRA: $1,500 a month', 'Brokerage: $1,500 a month'])
  await expect(move(page, 'IRA', 'up')).toBeDisabled()
  await expect(move(page, 'Brokerage', 'down')).toBeDisabled()

  await keep(page).focus()
  await page.keyboard.press(tabKey(browserName))
  await expect(move(page, 'IRA', 'down')).toBeFocused()
  await page.keyboard.press(tabKey(browserName))
  await expect(move(page, 'Brokerage', 'up')).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(sentence(page, 'Brokerage is now 2 of 3.')).toBeAttached()
  await expect(items(page)).toHaveText([/^Amount to keep in cash/, 'Brokerage: $1,500 a month', 'IRA: $1,500 a month'])
  // At the top its "up" button is off, so the other one has focus.
  await expect(move(page, 'Brokerage', 'down')).toBeFocused()
  await expectAdded(page, '$6,000.00', '$18,000.00')

  await page.reload()
  await expectAdded(page, '$6,000.00', '$18,000.00')
  await showSide(page, 'Plan')
  await expect(items(page)).toHaveText([/^Amount to keep in cash/, 'Brokerage: $1,500 a month', 'IRA: $1,500 a month'])
})

test('keeps focus on the pressed button while it can still be pressed', async ({ page, context }) => {
  const plan = twoSavings()
  const third = { ...plan.accounts[2]!, id: 'coins', type: 'crypto' as const, name: 'Coins' }
  await open(page, context, {
    ...plan,
    accounts: [...plan.accounts, third],
    contributions: [...plan.contributions, monthly('coins', 100)],
  })
  await showSide(page, 'Plan')

  await move(page, 'IRA', 'down').click()

  await expect(sentence(page, 'IRA is now 3 of 4.')).toBeAttached()
  await expect(move(page, 'IRA', 'down')).toBeFocused()
})

test('says that a move was not saved, and keeps the order', async ({ page, context }) => {
  await open(page, context)
  await showSide(page, 'Plan')
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })

  await move(page, 'Brokerage', 'up').click()

  await expect(order(page).getByRole('alert')).toHaveText('The order was not saved. Try again.')
  await expect(items(page)).toHaveText([/^Amount to keep in cash/, 'IRA: $1,500 a month', 'Brokerage: $1,500 a month'])
})

test('has no move buttons for one saving, and no section without savings or a choice', async ({ page, context }) => {
  await open(page, context, twoSavings([monthly('ira', 500)]))
  await showSide(page, 'Plan')
  await expect(items(page)).toHaveCount(2)
  await expect(order(page).getByRole('button', { name: /^Move / })).toHaveCount(0)
  await expect(order(page)).toContainText('Not chosen yet, stays in cash')

  await open(page, context, twoSavings([]))
  await showSide(page, 'Plan')
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible()
  await expect(heading(page)).toHaveCount(0)
})

test('sets the amount to keep in cash, refuses a wrong one, and goes back to the default', async ({
  page,
  context,
}) => {
  await open(page, context)
  await showSide(page, 'Plan')
  await expect(keep(page)).toHaveValue('10,000')
  await expect(order(page).getByText('Default', { exact: true })).toBeVisible()
  await expect(order(page)).toContainText("In today's dollars (January 2027); it rises with inflation.")
  await expect(order(page)).toContainText('It starts at the balance of Cash.')

  await keep(page).fill('12,000')
  await keep(page).blur()
  await expect(order(page).getByText('Your value', { exact: true })).toBeVisible()
  await expect(order(page)).toContainText(
    'Cash holds $10,000 at the plan start. Money left over goes there until it reaches this amount.',
  )
  await expect.poll(async () => (await stored(page)).cashToKeep).toEqual({ value: 1_200_000, source: 'entered' })

  await keep(page).fill('-5')
  await keep(page).blur()
  await expect(sentence(page, 'Enter zero or more.')).toBeVisible()
  await expect(order(page)).toContainText('The projection still uses $12,000.')
  expect((await stored(page)).cashToKeep.value).toBe(1_200_000)

  await keep(page).fill('')
  await keep(page).blur()
  await expect(sentence(page, 'Enter the amount to keep in cash.')).toBeVisible()

  await order(page).getByRole('button', { name: 'Reset to default', exact: true }).click()
  await expect(keep(page)).toHaveValue('10,000')
  await expect.poll(async () => (await stored(page)).cashToKeep).toEqual({ value: 1_000_000, source: 'default' })
})

for (const width of [1280, 320]) {
  test(`passes the screen checks with every part shown, ${width}px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 })
    const plan = twoSavings()
    const salary = plan.incomes[0]!.id
    const work = { ...plan.accounts[1]!, id: 'work', type: '401k' as const, name: 'W'.repeat(60) }
    const spare = { ...plan.accounts[0]!, id: 'spare', type: 'savings' as const, name: 'Rainy day' }
    await open(page, context, {
      ...plan,
      accounts: [...plan.accounts, work, spare],
      contributions: [
        { ...monthly('work', 0), from: 'paycheck', incomeId: salary, amount: { kind: 'percent', share: 1 } },
        { ...monthly('broker', 100), from: 'paycheck', incomeId: salary },
        monthly('ira', 500),
        { ...monthly('spare', 0), incomeId: salary, amount: { kind: 'percent', share: 0.1 } },
      ],
    })
    await showSide(page, 'Plan')

    await expect(order(page)).toContainText(`${'W'.repeat(60)}: 100% of Salary`)
    await expect(order(page)).toContainText('About $5,000 a month in total.')
    await expect(order(page)).toContainText('Your paycheck savings add up to more than your salary.')
    await expect(order(page)).toContainText('Rainy day: 10% of Salary')
    await expect(order(page)).toContainText('Only Cash counts.')
    await checkScreen(page)
  })
}
