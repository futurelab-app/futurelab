import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import {
  CURRENT_DATABASE,
  holdDatabase,
  NEWER_DATABASE,
  NEWER_FORMAT,
  otherTab,
  storedRecords,
  tabsWithDrafts,
  writePlan,
} from './database'
import { expect, test } from './fixtures'
import { answer, submit, type Answers } from './starter'

const RETURN = 'Investment return per year'
const INFLATION = 'Inflation per year'
const SALARY = 'Salary growth per year'
const EXPENSES = 'Expense growth per year'
const FEES = 'Investment fees per year'
const END_AGE = 'Plan to age'
const MONTH = 'Birth month'
const YEAR = 'Birth year'
const RETIREMENT = 'Retirement age'

const LASTS = 'Your money lasts until age 95.'
const left = (amount: string, age = 95) => `About ${amount} in cash and investments would be left at age ${age}.`
const ELSEWHERE = 'This value changed in another tab.'
const PAST_RETIREMENT = 'You are at or past this age, so income that ends at retirement is not counted.'
const BIRTH_YEAR_RANGE = 'Enter a birth year from 1927 to 2011.'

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

// Born January 1992, still earning.
const EARNER: Answers = {
  birthMonth: 'January',
  birthYear: '1992',
  retirementAge: '65',
  cash: '20,000',
  investments: '100,000',
  income: '60,000',
  spending: '36,000',
}

type StoredPlan = {
  revision: number
  assumptions: Record<string, { value: unknown; source: string }>
  members: { birthMonth: string; retirementAge: number; endAge: { value: number; source: string } }[]
  accounts: unknown[]
  incomes: unknown[]
  expenses: unknown[]
}

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

/** Resolves once the plan page is up. Its plan side is in the page even where another side is on screen. */
const planShown = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Assumptions', includeHidden: true })).toBeAttached()

async function showSide(page: Page, name: 'Plan' | 'Results') {
  await planShown(page)
  const tab = page.getByRole('tab', { name, exact: true })
  // Asked of the window, because after a resize the tabs take a moment to appear.
  if (page.viewportSize()!.width < 1024) await tab.click()
}

async function expectVerdict(page: Page, verdict: string, support?: string) {
  await showSide(page, 'Results')
  await expect(sentence(page, verdict)).toBeVisible()
  if (support) await expect(sentence(page, support)).toBeVisible()
}

/** Types a value on the plan side and leaves the field, which saves it. */
async function change(page: Page, label: string, value: string) {
  await showSide(page, 'Plan')
  await field(page, label).fill(value)
  await field(page, label).blur()
}

/** As `change`, and waits until it is written. */
async function save(page: Page, label: string, value: string) {
  const before = (await storedPlan(page)).revision
  await change(page, label, value)
  await expect.poll(async () => (await storedPlan(page)).revision).toBe(before + 1)
}

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
}

async function openPlan(page: Page, answers: Answers = SAVINGS) {
  await open(page)
  await answer(page, answers)
  await submit(page)
  await planShown(page)
}

test('every assumption starts filled in, marked as default, with its reason', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')

  for (const [label, value, reason] of [
    [RETURN, '6', 'A judgment, not a forecast or a statistic.'],
    [INFLATION, '2.5', 'A judgment, not a forecast. Try other values to see how much it matters.'],
    [SALARY, '2.5', 'Pay keeps pace with inflation, with no raises above it.'],
    [EXPENSES, '2.5', 'Your spending buys the same things over time.'],
    [FEES, '0', 'No fees assumed. Enter fund and advice fees if you pay them.'],
  ] as const) {
    await expect(field(page, label)).toHaveValue(value)
    await expect(field(page, label)).toHaveAccessibleDescription(`Default ${reason}`)
  }
  await expect(sentence(page, 'About 3.4% a year above inflation.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reset to default' })).toHaveCount(0)
})

test('a changed return or inflation moves the verdict, and survives a reload', async ({ page }) => {
  await openPlan(page)
  await expectVerdict(page, LASTS, left('$392,000'))

  await save(page, RETURN, '4')
  await expectVerdict(page, LASTS, left('$60,400'))

  await page.reload()
  await expectVerdict(page, LASTS, left('$60,400'))
  await showSide(page, 'Plan')
  await expect(field(page, RETURN)).toHaveValue('4')
  await expect(field(page, RETURN)).toHaveAccessibleDescription('Your value The default is 6%.')

  await page.getByRole('button', { name: 'Reset to default' }).click()
  await expect(field(page, RETURN)).toHaveValue('6')
  await expectVerdict(page, LASTS, left('$392,000'))

  await save(page, INFLATION, '4')
  await expectVerdict(page, LASTS, left('$116,000'))
  await page.reload()
  await expectVerdict(page, LASTS, left('$116,000'))
  await showSide(page, 'Plan')
  await expect(field(page, INFLATION)).toHaveValue('4')
  // Growth that nobody changed follows inflation.
  await expect(field(page, SALARY)).toHaveValue('4')
  await expect(field(page, EXPENSES)).toHaveValue('4')
})

test('an invalid or empty value says so, and changes neither the verdict nor the stored plan', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  for (const [typed, message] of [
    ['', 'Enter investment return.'],
    ['12abc', 'Enter a percentage from -50 to 50.'],
    ['-51', 'Enter a percentage from -50 to 50.'],
  ] as const) {
    await change(page, RETURN, typed)

    await expect(field(page, RETURN)).toHaveValue(typed)
    await expect(field(page, RETURN)).toHaveAttribute('aria-invalid', 'true')
    await expect(sentence(page, message)).toBeVisible()
    await expect(sentence(page, 'The projection still uses 6%.')).toBeVisible()
    await expectVerdict(page, LASTS, left('$392,000'))
    expect(await storedRecords(page)).toBe(before)
  }
})

test('saves as soon as the page is hidden, without waiting for typing to pause', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  // Time stands still from here, so the pause after typing never ends.
  await page.clock.install()
  await page.clock.pauseAt(new Date('2027-02-01T12:00:00'))
  await field(page, RETURN).fill('4')
  expect((await storedPlan(page)).revision).toBe(1)

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })

  await expect.poll(async () => (await storedPlan(page)).revision).toBe(2)
  expect((await storedPlan(page)).assumptions.investmentReturn!.value).toBe(0.04)
})

test('asks before a typed value that is not saved yet is lost with the page, and saves it for whoever stays', async ({
  page,
}) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  let asked = 0
  page.on('dialog', (dialog) => {
    asked++
    expect(dialog.type()).toBe('beforeunload')
    void dialog.dismiss()
  })
  // Time stands still from here, so the value cannot be saved before the page is asked to close.
  await page.clock.install()
  await page.clock.pauseAt(new Date('2027-02-01T12:00:00'))
  await field(page, RETURN).fill('4')
  await expect.poll(() => tabsWithDrafts(page)).toBe(1)
  await page.close({ runBeforeUnload: true })

  await expect.poll(() => asked).toBe(1)
  await expect.poll(async () => (await storedPlan(page)).assumptions.investmentReturn!.value).toBe(0.04)

  // With everything saved, leaving asks nothing.
  await expect(sentence(page, 'Saved')).toBeVisible()
  await page.clock.resume()
  await page.reload()
  await showSide(page, 'Plan')
  await expect(field(page, RETURN)).toHaveValue('4')
  expect(asked).toBe(1)
})

test('a birth date moves a plan-to age that is still the default, and never one that was entered', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const endAge = async () => (await storedPlan(page)).members[0]!.endAge

  // 97 years old, so the default is one year more.
  await change(page, YEAR, '1930')
  await expect.poll(endAge).toEqual({ value: 98, source: 'default' })
  await showSide(page, 'Plan')
  await change(page, YEAR, '1960')
  await expect.poll(endAge).toEqual({ value: 95, source: 'default' })

  await showSide(page, 'Plan')
  await change(page, END_AGE, '94')
  await expect.poll(endAge).toEqual({ value: 94, source: 'entered' })
  await showSide(page, 'Plan')
  await change(page, YEAR, '1930')
  await expect(
    sentence(page, 'With this birth date you are 97, and the plan ends at age 94. Raise Plan to age first.'),
  ).toBeVisible()
  expect(await endAge()).toEqual({ value: 94, source: 'entered' })
})

test('works by keyboard, and says "Saved" politely', async ({ page, browserName }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const next = () => page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

  await field(page, RETURN).focus()
  await field(page, RETURN).selectText()
  await page.keyboard.type('4')
  await page.keyboard.press('Enter')
  await expect(page.locator('[aria-live="polite"]', { has: sentence(page, 'Saved') })).toHaveCount(1)

  // The value is no longer the default, so the way back to it comes next.
  const reset = page.getByRole('button', { name: 'Reset to default' })
  await expect(reset).toBeVisible()
  await next()
  await expect(reset).toBeFocused()
  await expect(reset).toHaveAccessibleDescription(RETURN)
  await page.keyboard.press(browserName === 'webkit' ? 'Space' : 'Enter')
  await expect(field(page, RETURN)).toBeFocused()
  await expect(field(page, RETURN)).toHaveValue('6')

  for (const label of [INFLATION, SALARY, EXPENSES, FEES]) {
    await next()
    await expect(field(page, label)).toBeFocused()
  }
  await expect.poll(async () => (await storedPlan(page)).assumptions.investmentReturn!.source).toBe('default')
})

test('keeps typed text when another tab changes the same value, and lets the person choose', async ({
  context,
  page,
}) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const other = await context.newPage()
  await open(other)

  for (const [choice, mine, theirs, kept] of [
    ['Keep mine', '4', '7', 0.04],
    ['Use theirs', '5', '8', 0.08],
  ] as const) {
    await page.bringToFront()
    // Left unfinished, so that it is not saved before the other tab saves.
    await field(page, RETURN).fill(`${mine}x`)
    await other.bringToFront()
    await save(other, RETURN, theirs)

    await page.bringToFront()
    await expect(sentence(page, ELSEWHERE)).toBeVisible()
    await field(page, RETURN).fill(mine)
    await field(page, RETURN).blur()
    await expect(field(page, RETURN)).toHaveValue(mine)
    expect((await storedPlan(page)).assumptions.investmentReturn!.value).toBe(Number(theirs) / 100)

    await page.getByRole('button', { name: choice }).click()

    await expect(sentence(page, ELSEWHERE)).toHaveCount(0)
    await expect.poll(async () => (await storedPlan(page)).assumptions.investmentReturn!.value).toBe(kept)
    await expect(field(page, RETURN)).toHaveValue(String(kept * 100))
  }
})

test('keeps both changes when another tab changes a different value', async ({ context, page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  await field(page, RETURN).fill('4x')
  const other = await context.newPage()
  await open(other)
  await save(other, INFLATION, '4')

  await page.bringToFront()
  await expect(field(page, INFLATION)).toHaveValue('4')
  await save(page, RETURN, '4')

  await expect(sentence(page, ELSEWHERE)).toHaveCount(0)
  const { assumptions } = await storedPlan(page)
  expect([assumptions.investmentReturn!.value, assumptions.inflation!.value]).toEqual([0.04, 0.04])
})

test('lets nothing be edited in a plan from a newer version', async ({ context, page }) => {
  await openPlan(page)
  const plan = await storedPlan(page)
  const other = await otherTab(context)
  await writePlan(other, { ...plan, schemaVersion: NEWER_FORMAT }, CURRENT_DATABASE)
  const before = await storedRecords(other)

  await page.reload()
  await showSide(page, 'Plan')

  await expect(field(page, RETURN)).toHaveValue('6')
  await expect(field(page, RETURN)).not.toBeEditable()
  await expect(page.getByRole('button', { name: /Reset|Try again/ })).toHaveCount(0)
  expect(await storedRecords(page)).toBe(before)
})

test('keeps unsaved text, ready to copy, after another tab upgrades the database', async ({ context, page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const other = await otherTab(context)
  await page.bringToFront()
  await field(page, RETURN).fill('4.25x')

  await holdDatabase(other, NEWER_DATABASE)

  await expect(sentence(page, 'FutureLab was updated in another tab')).toBeVisible()
  await expect(field(page, RETURN)).not.toBeEditable()
  await field(page, RETURN).blur()
  await expect(field(page, RETURN)).toHaveValue('4.25x')
  await field(page, RETURN).selectText()
  expect(
    await field(page, RETURN).evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!),
    ),
  ).toBe('4.25x')
  await expect(
    sentence(page, "Changes not saved in this tab can't be saved. Copy what you need, then reload."),
  ).toBeVisible()
})

test('opens a plan stored by an earlier version, and changes only what is edited', async ({ context, page }) => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/plan-format-1.json', 'utf8')) as StoredPlan
  const other = await otherTab(context)
  await writePlan(other, fixture, CURRENT_DATABASE)
  await other.close()
  await open(page)
  await showSide(page, 'Plan')

  await expect(field(page, RETURN)).toHaveValue('6.5')
  await expect(field(page, INFLATION)).toHaveValue('3')
  await expect(field(page, SALARY)).toHaveValue('2')
  await expect(field(page, EXPENSES)).toHaveValue('3')
  await expect(field(page, FEES)).toHaveValue('0.1')
  await save(page, FEES, '0.25')

  const added = (items: unknown[], fields: object) => items.map((item) => ({ ...(item as object), ...fields }))
  expect(await storedPlan(page)).toEqual({
    ...fixture,
    // Saving writes the whole plan in the current format.
    schemaVersion: 2,
    changedAt: expect.any(String),
    accounts: added(fixture.accounts, { balanceMonth: null }),
    incomes: added(fixture.incomes, { payMonth: null }),
    expenses: added(fixture.expenses, { payMonth: null }),
    cashToKeep: { value: 1_800_000, source: 'default' },
    contributions: [],
    leftover: null,
    loans: [],
    properties: [],
    revision: 2,
    assumptions: { ...fixture.assumptions, investmentFee: { value: 0.0025, source: 'entered' } },
  })
})

test('a changed retirement age answers what if, and edits no income or spending', async ({ page }) => {
  await openPlan(page, EARNER)
  const { incomes, expenses } = await storedPlan(page)
  await showSide(page, 'Plan')
  await expect(sentence(page, PAST_RETIREMENT)).toHaveCount(0)

  for (const [age, verdict, support] of [
    ['60', 'Money runs short in March 2074 (age 82), $459,000 in total.'],
    ['67', LASTS, left('$32,400')],
    ['50', 'Money runs short in August 2056 (age 64), $1,090,000 in total.'],
  ] as const) {
    await save(page, RETIREMENT, age)
    await expectVerdict(page, verdict, support)
  }

  await page.reload()
  await showSide(page, 'Plan')
  await expect(field(page, RETIREMENT)).toHaveValue('50')
  const after = await storedPlan(page)
  expect([after.incomes, after.expenses]).toEqual([incomes, expenses])
})

test('says when the retirement age is already behind, until it is not', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  // 67 in the month the plan starts, and retiring at 67.
  await expect(sentence(page, PAST_RETIREMENT)).toBeVisible()
  await expect(field(page, RETIREMENT)).toHaveAccessibleDescription(PAST_RETIREMENT)

  await save(page, RETIREMENT, '68')

  await expect(sentence(page, PAST_RETIREMENT)).toHaveCount(0)
})

test('a later plan-to age moves the verdict, and the default can be put back', async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  await expect(field(page, END_AGE)).toHaveValue('95')
  await expect(field(page, END_AGE)).toHaveAccessibleDescription(
    'Default A long horizon, so money is not assumed to run out early.',
  )

  await save(page, END_AGE, '100')
  await expectVerdict(page, 'Your money lasts until age 100.', left('$333,000', 100))

  await page.reload()
  await showSide(page, 'Plan')
  await expect(field(page, END_AGE)).toHaveValue('100')
  await expect(field(page, END_AGE)).toHaveAccessibleDescription('Your value The default is 95.')
  await page.getByRole('button', { name: 'Reset to default' }).click()
  await expect(field(page, END_AGE)).toHaveValue('95')
  await expectVerdict(page, LASTS, left('$392,000'))
  expect((await storedPlan(page)).members[0]!.endAge).toEqual({ value: 95, source: 'default' })
})

test('an age out of range says so, and saves nothing', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  for (const [label, typed, message, used] of [
    [RETIREMENT, '15', 'Enter a whole age from 16 to 100.', 'age 67'],
    [RETIREMENT, '', 'Enter retirement age.', 'age 67'],
    [END_AGE, '67', 'Enter a whole age from 68 to 120.', 'age 95'],
    [END_AGE, '121', 'Enter a whole age from 68 to 120.', 'age 95'],
    [END_AGE, '', 'Enter plan-to age.', 'age 95'],
  ] as const) {
    await page.reload()
    await change(page, label, typed)

    await expect(field(page, label)).toHaveAttribute('aria-invalid', 'true')
    await expect(sentence(page, message)).toBeVisible()
    await expect(sentence(page, `The projection still uses ${used}.`)).toBeVisible()
    await expectVerdict(page, LASTS, left('$392,000'))
    expect(await storedRecords(page)).toBe(before)
  }
})

test('saves the birth month and year together, only when both are valid', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await showSide(page, 'Plan')
  const keeps = sentence(page, 'The projection still uses January 1960.')

  for (const [year, message] of [
    ['', 'Enter birth year.'],
    ['1900', BIRTH_YEAR_RANGE],
  ] as const) {
    await field(page, MONTH).selectOption({ label: 'March' })
    await change(page, YEAR, year)

    await expect(sentence(page, message)).toBeVisible()
    await expect(keeps).toBeVisible()
    await expect(field(page, MONTH)).toHaveValue('3')
    await expect(field(page, YEAR)).toHaveValue(year)
    await expectVerdict(page, LASTS, left('$392,000'))
    expect(await storedRecords(page)).toBe(before)
    await showSide(page, 'Plan')
  }

  await field(page, MONTH).selectOption({ label: 'Month' })
  await change(page, YEAR, '1962')
  await expect(sentence(page, 'Enter birth month.')).toBeVisible()
  await expect(field(page, MONTH)).toHaveAttribute('aria-invalid', 'true')
  expect(await storedRecords(page)).toBe(before)

  await field(page, MONTH).selectOption({ label: 'March' })
  await field(page, MONTH).blur()

  await expect.poll(async () => (await storedPlan(page)).members[0]!.birthMonth).toBe('1962-03')
  expect((await storedPlan(page)).revision).toBe(2)
  await showSide(page, 'Results')
  await expect(sentence(page, left('$392,000'))).toHaveCount(0)
  await page.reload()
  await showSide(page, 'Plan')
  await expect(field(page, MONTH)).toHaveValue('3')
  await expect(field(page, YEAR)).toHaveValue('1962')
})

test('every field about you works by keyboard, and says "Saved" politely', async ({ page, browserName }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const next = () => page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  const saved = page.locator('[aria-live="polite"]', { has: sentence(page, 'Saved') })
  const stored = async () => (await storedPlan(page)).members[0]!

  await field(page, MONTH).focus()
  // No Enter here: outside macOS, Chromium opens the list with it, and Tab then only closes the list.
  await page.keyboard.type('March')
  await expect.poll(async () => (await stored()).birthMonth).toBe('1960-03')
  await expect(saved).toHaveCount(1)

  for (const [label, typed] of [
    [YEAR, '1961'],
    [RETIREMENT, '70'],
  ] as const) {
    await next()
    await expect(field(page, label)).toBeFocused()
    await field(page, label).selectText()
    await page.keyboard.type(typed)
    await page.keyboard.press('Enter')
    await expect(saved).toHaveCount(1)
    await expect(sentence(page, 'Saved')).toHaveCount(0)
  }
  await expect.poll(stored).toMatchObject({ birthMonth: '1961-03', retirementAge: 70 })

  await field(page, END_AGE).focus()
  await field(page, END_AGE).selectText()
  await page.keyboard.type('90')
  await page.keyboard.press('Enter')
  await expect(saved).toHaveCount(1)
  await expect.poll(async () => (await stored()).endAge).toEqual({ value: 90, source: 'entered' })
})

test('asks which birth date to keep when another tab saved one too', async ({ context, page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  const other = await context.newPage()
  await open(other)

  await page.bringToFront()
  await field(page, YEAR).fill('19')
  await other.bringToFront()
  await save(other, YEAR, '1962')

  await page.bringToFront()
  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  await field(page, YEAR).fill('1958')
  await field(page, YEAR).blur()
  await expect(sentence(page, 'The projection still uses January 1962.')).toBeVisible()
  expect((await storedPlan(page)).members[0]!.birthMonth).toBe('1962-01')

  await page.getByRole('button', { name: 'Keep mine' }).click()

  await expect(sentence(page, ELSEWHERE)).toHaveCount(0)
  await expect.poll(async () => (await storedPlan(page)).members[0]!.birthMonth).toBe('1958-01')
})
