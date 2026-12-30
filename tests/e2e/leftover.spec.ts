import type { BrowserContext, Page } from '@playwright/test'
import { createStarterPlan, type PlanDoc } from '../../src/domain/plan'
import { storedRecords } from './database'
import { openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen, showSide } from './screens'

/** $24,000 a year is left of the pay, prices stay still, and $20,000 of cash is what there is to keep. */
function saver(): PlanDoc {
  let count = 0
  const plan = createStarterPlan(
    {
      birthMonth: '1992-01',
      retirementAge: 60,
      cashCents: 2_000_000,
      investmentCents: 10_000_000,
      yearlyIncomeCents: 6_000_000,
      yearlySpendingCents: 3_600_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
  const [cash, invested] = plan.accounts
  return {
    ...plan,
    accounts: [cash!, { ...invested!, id: 'broker', type: 'brokerage', name: 'Brokerage' }],
    assumptions: { ...plan.assumptions, inflation: { value: 0, source: 'entered' } },
  }
}

async function open(page: Page, context: BrowserContext, plan: PlanDoc = saver()) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await openStored(page, context, plan)
}

const UNCHOSEN = '$24,000 is left over in 2027. It stays in cash until you choose. Before tax.'
const CHOSEN = '$24,000 is left over in 2027 and goes into Brokerage. Before tax.'
const IN_CASH = '$24,000 is left over in 2027 and stays in cash. Before tax.'
const ZERO = 'Cash earns 0% unless you change it.'
const NOT_SAVED = 'Your choice was not saved. Free up device storage, then try again.'
const AGAIN = 'Leftover cash goes here now. You will choose again.'

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const question = (page: Page) => page.getByRole('heading', { name: 'Where should leftover cash go?', exact: true })
const radio = (page: Page, name: 'Keep it in cash' | 'Put it in an account') =>
  page.getByRole('radio', { name, exact: true })
const account = (page: Page) => page.getByRole('combobox', { name: 'Account', exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
// The savings order has a "Change" of its own.
const change = (page: Page) => button(page, 'Change').and(page.locator('[aria-describedby="left-over-line"]'))
const order = (page: Page) => page.getByRole('region', { name: 'Savings order', exact: true })
const accounts = (page: Page) => page.getByRole('region', { name: 'Accounts', exact: true })
const stored = async (page: Page) => (JSON.parse(await storedRecords(page)) as PlanDoc[])[0]!
// Safari moves to buttons with Option and Tab.
const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

async function expectNothingChosen(page: Page) {
  await expect(question(page)).toBeVisible()
  await expect(radio(page, 'Keep it in cash')).not.toBeChecked()
  await expect(radio(page, 'Put it in an account')).not.toBeChecked()
}

/** The cash at the end of a year, as the table has it. */
async function expectCash(page: Page, year: number, amount: string) {
  const table = page.getByRole('region', { name: /^Year by year/ })
  const titles = await table.getByRole('columnheader').allTextContents()
  await expect(
    table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${year} `) }) })
      .getByRole('cell')
      // The first column names the row and is not a cell.
      .nth(titles.indexOf('Cash') - 1),
  ).toHaveText(amount)
}

async function chooseBrokerage(page: Page) {
  await radio(page, 'Put it in an account').click()
  await account(page).selectOption({ label: 'Brokerage' })
  await button(page, 'Save choice').click()
}

test('asks where leftover cash goes, and after the choice the cash stops growing', async ({ page, context }) => {
  await open(page, context)
  await expectNothingChosen(page)
  await expect(sentence(page, UNCHOSEN)).toBeVisible()
  await expect(sentence(page, ZERO)).toBeVisible()
  await expectCash(page, 2027, '$44,000')
  await expectCash(page, 2028, '$68,000')

  await chooseBrokerage(page)

  const chosen = async () => {
    await expect(sentence(page, CHOSEN)).toBeVisible()
    await expect(question(page)).toHaveCount(0)
    await expect(sentence(page, ZERO)).toHaveCount(0)
    await expectCash(page, 2027, '$20,000')
    await expectCash(page, 2028, '$20,000')
    await showSide(page, 'Plan')
    await expect(accounts(page).getByRole('listitem').filter({ hasText: 'Brokerage' })).toContainText(
      'Gets leftover cash',
    )
    await expect(sentence(page, 'Gets leftover cash')).toHaveCount(1)
    await expect(order(page)).toContainText('Then, anything still leftBrokerage')
    await showSide(page, 'Results')
  }
  await expect(change(page)).toBeFocused()
  await chosen()
  await page.reload()
  await chosen()
})

test('asks again once the chosen account is deleted, which its delete question says', async ({ page, context }) => {
  await open(page, context, { ...saver(), leftover: { to: 'account', accountId: 'broker' } })
  await expect(sentence(page, CHOSEN)).toBeVisible()
  await showSide(page, 'Plan')

  await accounts(page).getByRole('button', { name: 'Edit Brokerage', exact: true }).click()
  await button(page, 'Delete account').click()
  const asked = page.getByRole('alertdialog', { name: 'Delete Brokerage?' })
  await expect(asked).toContainText(AGAIN)
  await asked.getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(asked).toHaveCount(0)

  await showSide(page, 'Results')
  await expectNothingChosen(page)
  await expect(sentence(page, UNCHOSEN)).toBeVisible()
  await expectCash(page, 2027, '$44,000')
  expect((await stored(page)).leftover).toBeNull()
})

test('asks again once the chosen account gets a type that cannot take it, which the form says', async ({
  page,
  context,
}) => {
  await open(page, context, { ...saver(), leftover: { to: 'account', accountId: 'broker' } })
  await showSide(page, 'Plan')

  await accounts(page).getByRole('button', { name: 'Edit Brokerage', exact: true }).click()
  await expect(sentence(page, AGAIN)).toHaveCount(0)
  const form = page.getByRole('form')
  await form.getByLabel('Type', { exact: true }).selectOption('401k')
  await expect(form.getByText(AGAIN, { exact: true })).toBeVisible()
  await button(page, 'Save account').click()
  await expect(form).toHaveCount(0)

  await showSide(page, 'Results')
  await expectNothingChosen(page)
  expect((await stored(page)).leftover).toBeNull()
})

test('drops a first pick with "Decide later", so that nothing is unsaved', async ({ page, context }) => {
  await open(page, context)
  await expect(button(page, 'Decide later')).toHaveCount(0)

  await radio(page, 'Keep it in cash').click()
  await button(page, 'Decide later').click()

  await expectNothingChosen(page)
  await expect(question(page)).toBeFocused()
  await expect(button(page, 'Decide later')).toHaveCount(0)
  expect((await stored(page)).leftover).toBeNull()
})

test('says what is missing from a choice, by keyboard', async ({ page, context, browserName }) => {
  await open(page, context)

  await button(page, 'Save choice').click()
  await expect(sentence(page, 'Choose where leftover cash goes.')).toBeVisible()
  await expect(radio(page, 'Keep it in cash')).toBeFocused()

  await page.keyboard.press('ArrowDown')
  await expect(radio(page, 'Put it in an account')).toBeChecked()
  await expect(sentence(page, 'Choose where leftover cash goes.')).toHaveCount(0)
  await button(page, 'Save choice').click()
  await expect(sentence(page, 'Choose an account.')).toBeVisible()
  await expect(account(page)).toBeFocused()
  expect((await stored(page)).leftover).toBeNull()

  await account(page).selectOption({ label: 'Brokerage' })
  await page.keyboard.press(tabKey(browserName))
  await expect(button(page, 'Save choice')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sentence(page, CHOSEN)).toBeVisible()
})

test('opens the saved choice with "Change", and leaves it with "Keep this choice"', async ({ page, context }) => {
  await open(page, context, { ...saver(), leftover: { to: 'cash' } })
  await expect(sentence(page, IN_CASH)).toBeVisible()

  await change(page).click()
  await expect(question(page)).toBeFocused()
  await expect(radio(page, 'Keep it in cash')).toBeChecked()
  await radio(page, 'Put it in an account').click()
  await button(page, 'Keep this choice').click()

  await expect(sentence(page, IN_CASH)).toBeVisible()
  await expect(change(page)).toBeFocused()
  expect((await stored(page)).leftover).toEqual({ to: 'cash' })

  await change(page).click()
  await expect(radio(page, 'Keep it in cash')).toBeChecked()
})

test('keeps what was picked when it cannot be saved, and says so', async ({ page, context }) => {
  await open(page, context)
  await expectNothingChosen(page)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })

  await chooseBrokerage(page)

  await expect(sentence(page, NOT_SAVED)).toBeVisible()
  await expect(radio(page, 'Put it in an account')).toBeChecked()
  await expect(account(page)).toHaveValue('broker')
  expect((await stored(page)).leftover).toBeNull()
})

for (const [leftover, name] of [
  [null, 'Choose'],
  [{ to: 'cash' as const }, 'Change'],
] as const) {
  test(`opens the question from the savings order with "${name}"`, async ({ page, context }) => {
    const plan = saver()
    await open(page, context, {
      ...plan,
      leftover,
      contributions: [
        {
          id: 'to-broker',
          accountId: 'broker',
          from: 'leftover',
          incomeId: null,
          amount: { kind: 'amount', cents: 10_000, frequency: 'monthly', growth: { kind: 'none' } },
          match: null,
        },
      ],
    })
    await showSide(page, 'Plan')

    await order(page).getByRole('button', { name, exact: true }).click()

    await expect(question(page)).toBeFocused()
    await expect(question(page)).toBeInViewport()
  })
}

const WARNING =
  'After your paycheck savings, pay does not cover spending from January 2027. ' +
  'Savings you already have cover the rest: $2,400 in 2027. Before tax.'

/** $5,000 of pay, $500 saved from it and $4,700 spent a month. */
function overSaver(cashCents: number): PlanDoc {
  const plan = saver()
  return {
    ...plan,
    accounts: [
      { ...plan.accounts[0]!, openingCents: cashCents },
      { ...plan.accounts[1]!, openingCents: 0 },
    ],
    expenses: [{ ...plan.expenses[0]!, amountCents: 470_000, frequency: 'monthly' }],
    contributions: [
      {
        id: 'to-broker',
        accountId: 'broker',
        from: 'paycheck',
        incomeId: plan.incomes[0]!.id,
        amount: { kind: 'amount', cents: 50_000, frequency: 'monthly', growth: { kind: 'none' } },
        match: null,
      },
    ],
  }
}

test('warns that savings pay for what is saved from the paycheck', async ({ page, context }) => {
  await open(page, context, overSaver(1_000_000_000))

  await expect(sentence(page, WARNING)).toBeVisible()
  await expect(page.getByText(/^Money runs short/)).toHaveCount(0)
})

test('warns beside a shortfall, on a screen 320px wide', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await open(page, context, overSaver(2_000_000))
  await showSide(page, 'Results')

  await expect(sentence(page, WARNING)).toBeVisible()
  await expect(page.getByText(/^Money runs short in /).last()).toBeVisible()
  await checkScreen(page)
})

test('says that a 529 is not checked for limits and never pays living costs', async ({ page, context }) => {
  const plan = saver()
  const school = { ...plan.accounts[1]!, id: 'school', type: 'plan529' as const, name: 'College' }
  await open(page, context, { ...plan, accounts: [...plan.accounts, school] })

  await radio(page, 'Put it in an account').click()
  await account(page).selectOption({ label: 'College' })

  await expect(sentence(page, 'FutureLab does not check yearly limits.')).toBeVisible()
  await expect(sentence(page, 'It is never used to pay living costs.')).toBeVisible()
})

test('turns off "Put it in an account" where no account can hold it', async ({ page, context }) => {
  const plan = saver()
  await open(page, context, { ...plan, accounts: [plan.accounts[0]!] })

  await expect(radio(page, 'Put it in an account')).toBeDisabled()
  await expect(sentence(page, 'Add an account under Accounts first.')).toBeVisible()
})

for (const width of [1280, 320]) {
  test(`passes the screen checks on the open card and on the line, ${width}px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 })
    const plan = saver()
    const name = 'W'.repeat(60)
    const school = { ...plan.accounts[1]!, id: 'school', type: 'plan529' as const, name }
    await open(page, context, { ...plan, accounts: [...plan.accounts, school] })
    await showSide(page, 'Results')

    await button(page, 'Save choice').click()
    await radio(page, 'Put it in an account').click()
    await button(page, 'Save choice').click()
    await expect(sentence(page, 'Choose an account.')).toBeVisible()
    await checkScreen(page)

    await account(page).selectOption({ label: name })
    await expect(sentence(page, 'It is never used to pay living costs.')).toBeVisible()
    await checkScreen(page)

    await button(page, 'Save choice').click()
    await expect(sentence(page, `$24,000 is left over in 2027 and goes into ${name}. Before tax.`)).toBeVisible()
    await checkScreen(page)
  })
}
