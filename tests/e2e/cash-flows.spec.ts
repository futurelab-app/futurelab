import type { Locator, Page } from '@playwright/test'
import { CURRENT_DATABASE, storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'
import { checkScreen } from './screens'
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

const PASSED = 'Not counted: retirement is before the plan starts.'
const NEVER = 'Never happens with your current retirement age.'
const TODAYS = "In today's dollars (January 2027)."
const AT_START = 'The amount in the month it starts.'
const SPREAD = 'Spread evenly across 12 months'
const PICK = 'Pick a month for a bonus, property tax or yearly insurance.'

type StoredItem = Record<string, unknown> & { id: string; name: string }
type StoredPlan = { members: { id: string }[]; incomes: StoredItem[]; expenses: StoredItem[] }

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

const planShown = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Income', exact: true, includeHidden: true })).toBeAttached()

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

async function openPlan(page: Page, answers: Answers = SAVINGS) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await answer(page, answers)
  await submit(page)
  await planShown(page)
  await showSide(page, 'Plan')
}

/** One of the two lists of the plan side, with its form. */
function list(page: Page, title: 'Income' | 'Expenses') {
  const kind = title === 'Income' ? 'income' : 'expense'
  const section = page.getByRole('region', { name: title, exact: true })
  const rows = section.getByRole('listitem')
  const form = section.locator('form')
  const button = (name: string | RegExp) => form.getByRole('button', { name, exact: true })
  const group = (name: 'Start' | 'End' | 'When') => form.getByRole('group', { name, exact: true })

  return {
    section,
    rows,
    form,
    button,
    group,
    row: (name: string) => rows.filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) }),
    edit: (name: string) => section.getByRole('button', { name: `Edit ${name}`, exact: true }),
    add: section.getByRole('button', { name: `Add ${kind}` }),
    field: (label: string) => form.getByLabel(label, { exact: true }),
    growth: form.getByRole('radiogroup', { name: 'Yearly growth' }),
    choose: (name: 'Start' | 'End' | 'When', choice: string) =>
      group(name).getByRole('radio', { name: choice, exact: true }).click(),
    async save() {
      await button(`Save ${kind}`).click()
      await expect(form).toHaveCount(0)
    },
    async remove(name: string) {
      await section.getByRole('button', { name: `Edit ${name}`, exact: true }).click()
      await button(`Delete ${kind}`).click()
      const asked = page.getByRole('alertdialog', { name: `Delete ${name}?` })
      await asked.getByRole('button', { name: `Delete ${kind}`, exact: true }).click()
      await expect(asked).toHaveCount(0)
      await expect(form).toHaveCount(0)
    },
  }
}

type List = ReturnType<typeof list>

/** Fills in a new item and leaves its form open. */
async function fill(items: List, name: string, amount: string) {
  await items.add.click()
  await items.field('Name').fill(name)
  await items.field('Amount').fill(amount)
}

async function retireAt(page: Page, age: string) {
  await showSide(page, 'Plan')
  await page.getByLabel('Retirement age').fill(age)
  await page.getByLabel('Retirement age').blur()
  await expect.poll(async () => (await storedRecords(page)).includes(`"retirementAge":${age}`)).toBe(true)
}

/** An income of $1,000 a month from another job, from now until age 70. */
/** The words of each radio button in a group. */
const choices = (group: Locator) => group.locator('label')

const growthChoice = (items: List, name: string) => items.growth.getByRole('radio', { name, exact: true })

async function fillPartTime(income: List) {
  await fill(income, 'Part-time work', '1000')
  await income.form.getByRole('radio', { name: 'Other income' }).click()
  await income.button('Now until retirement').click()
  await income.choose('End', 'At an age')
  await income.group('End').getByLabel('Age', { exact: true }).fill('70')
}

test('adds an income, which reaches the projection only on Save', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  await expectLeft(page, '$392,000')
  await showSide(page, 'Plan')
  const before = await storedRecords(page)

  await fillPartTime(income)
  await expect(growthChoice(income, 'Follow inflation')).toBeChecked()
  await expect(income.button('Now until age 70')).toBeVisible()
  await expectLeft(page, '$392,000')
  expect(await storedRecords(page)).toBe(before)

  await showSide(page, 'Plan')
  await income.save()
  await expect(income.add).toBeFocused()
  await expect(income.row('Part-time work')).toContainText('$1,000 per month')
  await expect(income.row('Part-time work')).toContainText('Now until age 70')
  await expectLeft(page, '$465,000')

  await page.reload()
  await expectLeft(page, '$465,000')
  const plan = await storedPlan(page)
  const memberId = plan.members[0]!.id
  expect(plan.incomes).toEqual([
    {
      id: expect.any(String),
      ownerId: memberId,
      name: 'Part-time work',
      kind: 'other',
      amountCents: 100_000,
      frequency: 'monthly',
      growth: { kind: 'inflation' },
      start: { at: 'planStart' },
      end: { at: 'age', memberId, age: 70 },
      payMonth: null,
    },
  ])
})

test('starts a new income as a salary per month, from now until retirement', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  await income.add.click()

  await expect(income.field('Name')).toBeFocused()
  await expect(income.field('Name')).toHaveValue('')
  await expect(income.field('Amount')).toHaveValue('')
  await expect(income.form.getByRole('radio', { name: 'Salary', exact: true })).toBeChecked()
  await expect(income.field('Frequency')).toHaveValue('monthly')
  await expect(growthChoice(income, 'Follow plan salary growth')).toBeChecked()
  await expect(choices(income.growth)).toHaveText(['Follow plan salary growth', 'Custom rate', 'Stays the same'])
  await expect(income.button('Now until retirement')).toHaveAttribute('aria-expanded', 'false')
  await expect(income.field('Frequency').getByRole('option')).toHaveText([
    'Per month',
    'Per year',
    'Every week',
    'Every two weeks',
    'One time',
  ])
  await expect(income.field('Amount')).toHaveAccessibleDescription(TODAYS)

  await income.field('Amount').fill('6000')
  await expect(income.field('Amount')).toHaveAccessibleDescription(`About $72,000 a year ${TODAYS}`)
  await expect(income.field('When in the year')).toHaveCount(0)
  await income.field('Frequency').selectOption({ label: 'Per year' })
  await expect(income.field('When in the year')).toHaveValue('')
  await expect(income.field('When in the year')).toHaveAccessibleDescription(PICK)
  await expect(income.field('When in the year').getByRole('option')).toHaveText([
    SPREAD,
    'In January',
    'In February',
    'In March',
    'In April',
    'In May',
    'In June',
    'In July',
    'In August',
    'In September',
    'In October',
    'In November',
    'In December',
  ])
  await expect(sentence(page, 'About $500 a month')).toBeVisible()
  await income.field('When in the year').selectOption({ label: 'In March' })
  await expect(income.form.getByText(/^About \$/)).toHaveCount(0)

  // Another frequency hides the month, and coming back finds the choice again.
  await income.field('Frequency').selectOption({ label: 'One time' })
  await expect(income.field('When in the year')).toHaveCount(0)
  await expect(income.form.getByText(/^About \$/)).toHaveCount(0)
  await income.field('Frequency').selectOption({ label: 'Per year' })
  await expect(income.field('When in the year')).toHaveValue('3')
})

/** One figure of a month's row, counting the columns after the month from 0. */
const monthCell = (page: Page, month: string, column: number) =>
  page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: month, exact: true }) })
    .getByRole('cell')
    .nth(column)

const PAID = [
  { title: 'Income', name: 'Yearly bonus', column: 1, otherMonths: '$0', paidMonth: '$12,000' },
  // The starting plan already spends $2,000 a month.
  { title: 'Expenses', name: 'Property tax', column: 2, otherMonths: '$2,000', paidMonth: '$14,000' },
] as const

for (const { title, name, column, otherMonths, paidMonth } of PAID) {
  test(`shows an amount paid in March, under ${title}, in March alone`, async ({ page }) => {
    // The offline notice fades in over the form, where a contrast check can catch it half faded. It does not fade
    // for someone who asks for less motion.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openPlan(page)
    const items = list(page, title)

    // This person retires as the plan starts, so the income needs an end of its own.
    if (title === 'Income') {
      await fillPartTime(items)
      await items.field('Name').fill(name)
      await items.field('Amount').fill('12,000')
    } else await fill(items, name, '12,000')
    await items.field('Frequency').selectOption({ label: 'Per year' })
    await items.field('When in the year').selectOption({ label: 'In March' })
    await checkScreen(page)
    await items.save()
    await expect(items.row(name)).toContainText('$12,000 per year, paid in March')

    await showSide(page, 'Results')
    await page.getByRole('button', { name: /^2027/ }).click()
    await expect(monthCell(page, 'Feb 2027', column)).toHaveText(otherMonths)
    await expect(monthCell(page, 'Mar 2027', column)).toHaveText(paidMonth)
    await expect(monthCell(page, 'Apr 2027', column)).toHaveText(otherMonths)

    await page.reload()
    await showSide(page, 'Plan')
    await items.edit(name).click()
    await expect(items.field('When in the year')).toHaveValue('3')
  })
}

test('forgets the month of an amount that is no longer yearly', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  const stored = async () => (await storedPlan(page)).expenses.find(({ name }) => name === 'Insurance')!

  await fill(expenses, 'Insurance', '1,200')
  await expenses.field('Frequency').selectOption({ label: 'Per year' })
  await expenses.field('When in the year').selectOption({ label: 'In September' })
  await expenses.save()
  expect((await stored()).payMonth).toBe(9)

  await expenses.edit('Insurance').click()
  await expenses.field('Frequency').selectOption({ label: 'Per month' })
  await expenses.save()
  expect((await stored()).payMonth).toBeNull()
  await expect(expenses.row('Insurance')).toContainText('$1,200 per month')
  await expect(expenses.row('Insurance')).not.toContainText('paid in')
})

test("changes the growth with the kind only until one is chosen, and says which month's dollars", async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  const kind = (name: string) => income.form.getByRole('radio', { name, exact: true }).click()
  const follows = (name: string) => expect(growthChoice(income, name)).toBeChecked()
  const grow = (name: string) => growthChoice(income, name).click()
  await income.add.click()

  await kind('Other income')
  await follows('Follow inflation')
  await expect(choices(income.growth)).toHaveText(['Follow inflation', 'Custom rate', 'Stays the same'])
  await expect(income.field('Amount')).toHaveAccessibleDescription(TODAYS)
  await kind('Salary')
  await follows('Follow plan salary growth')

  await grow('Stays the same')
  await expect(income.field('Amount')).toHaveAccessibleDescription(AT_START)
  await kind('Other income')
  await follows('Stays the same')

  await grow('Custom rate')
  await expect(income.field('Amount')).toHaveAccessibleDescription(AT_START)
  await expect(income.field('Growth rate per year')).toHaveAttribute('inputmode', 'text')
  await income.field('Growth rate per year').fill('31')
  await income.button('Save income').click()
  await expect(sentence(page, 'Enter a percentage from -10 to 30.')).toBeVisible()
  await kind('Salary')
  await follows('Custom rate')
})

test('reports wrong entries on Save, and focuses the first', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  const before = await storedRecords(page)

  await income.add.click()
  await income.button('Save income').click()

  await expect(income.field('Name')).toBeFocused()
  await expect(income.field('Name')).toHaveAccessibleDescription('Enter name.')
  await expect(income.field('Amount')).toHaveAccessibleDescription(`${TODAYS} Enter amount.`)

  await income.field('Name').fill('Consulting')
  await income.field('Amount').fill('500')
  await income.button('Now until retirement').click()
  await income.choose('Start', 'At an age')
  await income.group('Start').getByLabel('Age', { exact: true }).fill('72')
  await income.choose('End', 'At an age')
  await income.group('End').getByLabel('Age', { exact: true }).fill('70')
  // Closed again, the editor still opens on the error, and the first wrong field takes focus.
  await income.button('From age 72 until age 70').click()
  await income.button('Save income').click()

  await expect(sentence(page, 'End must be after start.')).toBeVisible()
  await expect(income.group('End').getByLabel('Age', { exact: true })).toBeFocused()
  expect(await storedRecords(page)).toBe(before)

  await income.group('End').getByLabel('Age', { exact: true }).fill('75')
  await expect(sentence(page, 'End must be after start.')).toHaveCount(0)
  await income.save()
  await expect(income.row('Consulting')).toContainText('From age 72 until age 75')
})

test('asks before Escape drops what was typed in the start and end editor', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  await income.add.click()
  await income.button('Now until retirement').click()
  await income.choose('End', 'At an age')
  const age = income.group('End').getByLabel('Age', { exact: true })
  await age.fill('75')

  await page.keyboard.press('Escape')
  const asked = page.getByRole('alertdialog', { name: 'Discard your changes?' })
  await asked.getByRole('button', { name: 'Keep editing' }).click()
  await expect(asked).toHaveCount(0)

  await expect(age).toHaveValue('75')
  await expect(age).toBeFocused()
  await expect(income.button('Now until age 75')).toHaveAttribute('aria-expanded', 'true')
})

test('shows the empty state, takes a one-time income and deletes it', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  await expect(income.section.getByRole('heading', { name: 'No income yet' })).toBeVisible()
  await expect(income.section.getByText('Add income to see it in the projection.')).toBeVisible()
  await expect(income.rows).toHaveCount(0)

  await fill(income, 'Sale of a boat', '10,000')
  await income.field('Frequency').selectOption({ label: 'One time' })
  await income.button('Once, choose when').click()
  await income.button('Save income').click()
  await expect(income.form.getByText('Enter month.')).toBeVisible()
  await expect(income.field('Month')).toBeFocused()
  await income.field('Month').selectOption({ label: 'January' })
  await income.field('Year').fill('2030')
  await expect(income.button('Once, in January 2030')).toBeVisible()
  await income.save()

  await expect(income.row('Sale of a boat')).toContainText('$10,000 one time')
  await expect(income.row('Sale of a boat')).toContainText('Once, in January 2030')
  await expect(income.section.getByRole('heading', { name: 'No income yet' })).toHaveCount(0)

  await income.remove('Sale of a boat')
  await expect(income.section.getByRole('heading', { name: 'No income yet' })).toBeVisible()
  await expect(income.add).toBeFocused()
  await expectLeft(page, '$392,000')
})

test('moves every income that ends at retirement with the retirement age', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  await retireAt(page, '70')

  await fill(income, 'Consulting', '1000')
  await income.save()
  await fill(income, 'Bridge job', '100')
  await income.button('Now until retirement').click()
  await income.choose('Start', 'At an age')
  await income.group('Start').getByLabel('Age', { exact: true }).fill('69')
  await income.save()
  await expect(income.row('Bridge job')).toContainText('From age 69 until retirement')
  await expect(sentence(page, PASSED)).toHaveCount(0)
  await expect(sentence(page, NEVER)).toHaveCount(0)
  await income.remove('Bridge job')
  await expectLeft(page, '$465,000')

  await showSide(page, 'Plan')
  await fill(income, 'Bridge job', '100')
  await income.button('Now until retirement').click()
  await income.choose('Start', 'At an age')
  await income.group('Start').getByLabel('Age', { exact: true }).fill('69')
  await income.save()

  await retireAt(page, '67')
  await expect(income.row('Consulting')).toContainText(PASSED)
  await expect(income.row('Bridge job')).toContainText(NEVER)
  await expectLeft(page, '$392,000')

  // A row that is not counted can still be changed.
  await showSide(page, 'Plan')
  await income.edit('Consulting').click()
  await income.field('Name').fill('Advising')
  await income.save()
  await expect(income.row('Advising')).toContainText(PASSED)
})

/** A one-time $50,000 at age 70, left open for more choices. */
async function fillRoof(expenses: List) {
  await fill(expenses, 'New roof', '50,000')
  await expenses.field('Frequency').selectOption({ label: 'One time' })
  await expenses.button('Once, choose when').click()
  await expenses.choose('When', 'At an age')
  await expenses.group('When').getByLabel('Age', { exact: true }).fill('70')
}

test('adds a one-time expense, with or without growth', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await expectLeft(page, '$392,000')
  await showSide(page, 'Plan')
  const before = await storedRecords(page)

  await fillRoof(expenses)
  await expect(expenses.button('Once, at age 70')).toBeVisible()
  await expectLeft(page, '$392,000')
  expect(await storedRecords(page)).toBe(before)

  await showSide(page, 'Plan')
  await expenses.save()
  await expect(expenses.add).toBeFocused()
  await expect(expenses.row('New roof')).toContainText('Other')
  await expect(expenses.row('New roof')).toContainText('$50,000 one time')
  await expect(expenses.row('New roof')).toContainText('Once, at age 70')
  await expectLeft(page, '$278,000')
  await page.reload()
  await expectLeft(page, '$278,000')

  await showSide(page, 'Plan')
  await expenses.edit('New roof').click()
  await growthChoice(expenses, 'Stays the same').click()
  await expenses.save()
  await expectLeft(page, '$286,000')
  await page.reload()
  await expectLeft(page, '$286,000')
})

test('adds an income and a one-time expense to the same plan', async ({ page }) => {
  await openPlan(page)
  const income = list(page, 'Income')
  const expenses = list(page, 'Expenses')

  await fillPartTime(income)
  await income.save()
  await fillRoof(expenses)
  await expenses.save()

  await expectLeft(page, '$358,000')
  await page.reload()
  await expectLeft(page, '$358,000')
})

test('starts a new expense as "Other" per month, to the end of the plan', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await expenses.add.click()

  await expect(expenses.field('Name')).toBeFocused()
  await expect(expenses.field('Name')).toHaveValue('')
  await expect(expenses.field('Amount')).toHaveValue('')
  await expect(expenses.field('Category')).toHaveValue('Other')
  await expect(expenses.field('Category').getByRole('option')).toHaveText([
    'Housing',
    'Utilities',
    'Food',
    'Transportation',
    'Insurance',
    'Healthcare',
    'Travel',
    'Entertainment',
    'Shopping',
    'Education',
    'Childcare',
    'Family support',
    'Charitable giving',
    'Other',
  ])
  await expect(expenses.field('Frequency')).toHaveValue('monthly')
  await expect(expenses.button('Now to the end of the plan')).toHaveAttribute('aria-expanded', 'false')
  await expect(growthChoice(expenses, 'Follow plan expense growth')).toBeChecked()
  await expect(choices(expenses.growth)).toHaveText(['Follow plan expense growth', 'Custom rate', 'Stays the same'])
  await expect(expenses.field('Amount')).toHaveAccessibleDescription(TODAYS)

  await expenses.button('Now to the end of the plan').click()
  await expect(
    sentence(page, "Payments stop before the end month. 'Now' means January 2027, when the plan starts."),
  ).toBeVisible()
  await expenses.choose('Start', 'On a date')
  await expect(expenses.field('Month')).toHaveValue('')
  await expect(expenses.field('Year')).toHaveValue('')
  await expenses.field('Month').selectOption({ label: 'January' })
  await expenses.field('Year').fill('2030')
  await expenses.field('Frequency').selectOption({ label: 'One time' })
  await expenses.choose('When', 'On a date')
  await expenses.field('Month').selectOption({ label: 'January' })
  await expenses.field('Year').fill('2030')
  await expect(expenses.button('Once, in January 2030')).toBeVisible()
})

test('keeps an amount in one piece on the narrowest screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await fill(expenses, 'Everything', '1,000,000,000,000')
  await expenses.field('Frequency').selectOption({ label: 'Every two weeks' })
  await expenses.save()

  const amount = expenses.row('Everything').getByText('$1,000,000,000,000 every two weeks')
  // The number is the first word: all of it is on one line if its characters share one box.
  const lines = await amount.evaluate((element) => {
    const range = document.createRange()
    range.setStart(element.firstChild!, 0)
    range.setEnd(element.firstChild!, element.textContent!.indexOf(' '))
    return range.getClientRects().length
  })
  expect(lines).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  )
})

test('takes every frequency, and shows the empty state once all are deleted', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await expect(expenses.row('Living expenses')).toContainText('$24,000 per year')
  await expenses.remove('Living expenses')
  await expect(expenses.section.getByRole('heading', { name: 'No expenses yet' })).toBeVisible()
  await expect(expenses.section.getByText('Add what you spend so the projection can draw it down.')).toBeVisible()

  const frequencies = [
    ['Per month', '$100 per month', 'About $1,200 a year'],
    ['Per year', '$100 per year', 'About $8 a month'],
    ['Every week', '$100 every week', 'About $5,200 a year'],
    ['Every two weeks', '$100 every two weeks', 'About $2,600 a year'],
  ] as const
  for (const [label, phrase, other] of frequencies) {
    await fill(expenses, label, '100')
    await expenses.field('Frequency').selectOption({ label })
    await expect(sentence(page, other)).toBeVisible()
    await expenses.save()
    await expect(expenses.row(label)).toContainText(phrase)
  }

  expect((await storedPlan(page)).expenses.map((expense) => expense.frequency)).toEqual([
    'monthly',
    'yearly',
    'weekly',
    'biweekly',
  ])
  await expect(expenses.rows).toHaveCount(4)
})

test('grows an expense at a rate of its own', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')

  // From the start of the plan, the plan's own 2.5% as a custom rate changes nothing.
  await expenses.edit('Living expenses').click()
  await growthChoice(expenses, 'Custom rate').click()
  await expect(expenses.field('Amount')).toHaveAccessibleDescription(`About $2,000 a month ${AT_START}`)
  await expenses.field('Growth rate per year').fill('2.5')
  await expenses.save()
  await expectLeft(page, '$392,000')
  expect((await storedPlan(page)).expenses[0]!.growth).toEqual({ kind: 'custom', rate: 0.025 })

  await page.reload()
  await showSide(page, 'Plan')
  await expenses.edit('Living expenses').click()
  await expect(expenses.field('Growth rate per year')).toHaveValue('2.5')
  await expenses.field('Growth rate per year').fill('6')
  await expenses.save()
  await showSide(page, 'Results')
  await expect(page.getByText(/^Money runs short in /).first()).toBeVisible()
})

test('wraps a long name and phrase on the narrowest screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  const name = 'Épargne-été-Müller-São-Tomé-'.padEnd(60, 'é')

  await fill(expenses, name, '1,000,000,000,000')
  await expenses.field('Frequency').selectOption({ label: 'Every two weeks' })
  await expenses.button('Now to the end of the plan').click()
  await expenses.choose('Start', 'On a date')
  await expenses.field('Month').selectOption({ label: 'September' })
  await expenses.field('Year').fill('2030')
  await expenses.choose('End', 'At an age')
  await expenses.group('End').getByLabel('Age', { exact: true }).fill('94')
  await expect(expenses.button('From September 2030 until age 94')).toBeVisible()
  expect(await fits()).toBe(true)

  await expenses.save()
  await expect(expenses.row(name)).toContainText('From September 2030 until age 94')
  expect(await fits()).toBe(true)
})

test('keeps an open form across the tabs and across a resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await fill(expenses, 'Boat', '75')
  await expenses.button('Now to the end of the plan').click()
  await expenses.choose('End', 'At an age')
  const age = expenses.group('End').getByLabel('Age', { exact: true })
  await age.fill('80')

  await page.setViewportSize({ width: 800, height: 800 })
  await showSide(page, 'Results')
  await showSide(page, 'Plan')
  await expect(age).toHaveValue('80')
  await page.setViewportSize({ width: 1280, height: 800 })

  await expect(expenses.field('Name')).toHaveValue('Boat')
  await expect(expenses.field('Amount')).toHaveValue('75')
  await expect(expenses.button('Now until age 80')).toHaveAttribute('aria-expanded', 'true')
  await expenses.save()
  await expect(expenses.row('Boat')).toContainText('Now until age 80')
})

test('leaves the row unchanged when a save or a delete fails', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  const before = await storedRecords(page)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('No room', 'QuotaExceededError')
    }
  })

  await expenses.edit('Living expenses').click()
  await expenses.field('Amount').fill('30,000')
  await expenses.button('Save expense').click()
  await expect(sentence(page, 'Not saved. Free up device storage, then save again.')).toBeVisible()
  await expect(expenses.field('Amount')).toHaveValue('30,000')

  await expenses.button('Delete expense').click()
  const asked = page.getByRole('alertdialog', { name: 'Delete Living expenses?' })
  await asked.getByRole('button', { name: 'Delete expense', exact: true }).click()
  await expect(sentence(page, 'Living expenses was not deleted. Try again.')).toBeVisible()
  expect(await storedRecords(page)).toBe(before)

  await expenses.button('Cancel').click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(expenses.row('Living expenses')).toContainText('$24,000 per year')
})

test('chooses a start and an end by keyboard alone', async ({ browserName, page }) => {
  // WebKit keeps buttons out of the plain Tab order on a Mac.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  await fill(expenses, 'Boat', '75')

  await expenses.field('Frequency').focus()
  await page.keyboard.press(tab)
  await expect(expenses.button('Now to the end of the plan')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press(tab)
  await expect(expenses.group('Start').getByRole('radio', { name: 'Now' })).toBeFocused()
  await page.keyboard.press(tab)
  await expect(expenses.group('End').getByRole('radio', { name: 'End of plan' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(expenses.group('End').getByRole('radio', { name: 'At an age' })).toBeChecked()
  await page.keyboard.press(tab)
  await expect(expenses.group('End').getByLabel('Age', { exact: true })).toBeFocused()
  await page.keyboard.type('80')
  await page.keyboard.press('Enter')

  await expect(expenses.form).toHaveCount(0)
  await expect(expenses.row('Boat')).toContainText('Now until age 80')
})

test('changes an expense whose start has passed, and refuses another past start', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')
  const plan = await storedPlan(page)
  const start = { at: 'month', month: '2025-01' }
  await writePlan(page, { ...plan, expenses: [{ ...plan.expenses[0]!, start }] }, CURRENT_DATABASE)
  await page.reload()
  await showSide(page, 'Plan')
  await expect(expenses.row('Living expenses')).toContainText('From January 2025 until the end of the plan')

  await expenses.edit('Living expenses').click()
  await expenses.field('Name').fill('Household')
  await expenses.save()
  await expect(expenses.row('Household')).toContainText('From January 2025 until the end of the plan')
  expect((await storedPlan(page)).expenses[0]).toMatchObject({ name: 'Household', start })

  await expenses.edit('Household').click()
  await expenses.button('From January 2025 until the end of the plan').click()
  await expenses.group('Start').getByLabel('Month', { exact: true }).selectOption({ label: 'February' })
  await expenses.button('Save expense').click()
  await expect(sentence(page, 'Choose January 2027 or later.')).toBeVisible()
  expect((await storedPlan(page)).expenses[0]).toMatchObject({ start })
})

test('says when a yearly amount never reaches the month it is paid in', async ({ page }) => {
  await openPlan(page)
  const expenses = list(page, 'Expenses')

  // April to December 2027 holds no March.
  await fill(expenses, 'Insurance', '1,200')
  await expenses.field('Frequency').selectOption({ label: 'Per year' })
  await expenses.field('When in the year').selectOption({ label: 'In March' })
  await expenses.button('Now to the end of the plan').click()
  await expenses.choose('Start', 'On a date')
  await expenses.group('Start').getByLabel('Month', { exact: true }).selectOption({ label: 'April' })
  await expenses.group('Start').getByLabel('Year', { exact: true }).fill('2027')
  await expenses.choose('End', 'On a date')
  await expenses.group('End').getByLabel('Month', { exact: true }).selectOption({ label: 'December' })
  await expenses.group('End').getByLabel('Year', { exact: true }).fill('2027')
  await expenses.save()

  await expect(expenses.row('Insurance')).toContainText('Never happens: its month is outside these dates.')
})

test('says which savings stop with a deleted salary, and counts none of them afterwards', async ({ page }) => {
  // Born January 1990, saving 10% of a salary that runs for decades.
  await openPlan(page, { ...SAVINGS, birthYear: '1990', income: '120,000' })
  const accounts = page.getByRole('region', { name: 'Accounts' })
  const account = accounts.locator('form')
  await accounts.getByRole('button', { name: 'Add account' }).click()
  await account.getByLabel('Type', { exact: true }).selectOption({ label: '401(k)' })
  await account.getByLabel('Balance', { exact: true }).fill('10,000')
  await account.getByRole('radio', { name: 'A percent of salary', exact: true }).click()
  await account.getByLabel('Percent of Salary', { exact: true }).fill('10')
  await account.getByRole('button', { name: 'Save account' }).click()
  await expect(account).toHaveCount(0)

  const saved = page.getByRole('columnheader', { name: 'You saved', exact: true })
  await showSide(page, 'Results')
  await expect(saved).toBeVisible()
  await showSide(page, 'Plan')

  const income = list(page, 'Income')
  await income.edit('Salary').click()
  await income.button('Delete income').click()
  const asked = page.getByRole('alertdialog', { name: 'Delete Salary?' })
  await expect(asked).toContainText(
    "Savings that stop with Salary will no longer be counted: 401(k). The projection updates right away. This can't be undone.",
  )
  await checkScreen(page)
  await asked.getByRole('button', { name: 'Delete income', exact: true }).click()
  await expect(income.form).toHaveCount(0)

  await expect(accounts.getByText('Not counted: choose the income again.', { exact: true })).toBeVisible()
  await showSide(page, 'Results')
  await expect(page.getByRole('columnheader', { name: 'Spending', exact: true })).toBeVisible()
  await expect(saved).toHaveCount(0)

  // The saving is kept, and waits for a salary.
  await showSide(page, 'Plan')
  await accounts.getByRole('button', { name: 'Edit 401(k)', exact: true }).click()
  await expect(account.getByText('Add a salary under Income first.', { exact: true })).toBeVisible()
  await account.getByLabel('Name', { exact: true }).fill('Work plan')
  await account.getByRole('button', { name: 'Save account' }).click()
  await expect(account).toHaveCount(0)

  await fill(income, 'New salary', '5,000')
  await income.save()
  await accounts.getByRole('button', { name: 'Edit Work plan', exact: true }).click()
  await expect(account.getByLabel('Which salary', { exact: true })).toHaveValue('')
  await account.getByLabel('Which salary', { exact: true }).selectOption({ label: 'New salary' })
  await account.getByRole('button', { name: 'Save account' }).click()
  await expect(accounts.getByText('You add 10% of salary', { exact: true })).toBeVisible()
})
