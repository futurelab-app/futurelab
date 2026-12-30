import type { BrowserContext, Page } from '@playwright/test'
import { CURRENT_DATABASE, otherTab, storedRecords, writePlan } from './database'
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

const NOT_SAVED = 'Not saved. Free up device storage, then save again.'
const ELSEWHERE = 'This plan changed in another tab. Your entry is still here.'
const CHOOSE_CHANGE = 'Choose how the value changes.'
const CHANGE_RANGE = 'Enter a percentage from -50 to 50.'
const EMPTY = 'Add a home, a car or anything else you would count. It is never spent to cover expenses.'
const DELETE_BODY = "Your net worth and projection update right away. This can't be undone."

type StoredProperty = {
  id: string
  kind: string
  name: string
  valueCents: number
  change: { kind: string; rate?: number }
  balanceMonth: string | null
}
type StoredPlan = { revision: number; properties: StoredProperty[] }

const storedPlan = async (page: Page) => (JSON.parse(await storedRecords(page)) as StoredPlan[])[0]!
const storedProperties = async (page: Page) => (await storedPlan(page)).properties

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

const planShown = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Property', exact: true, includeHidden: true })).toBeAttached()

async function showSide(page: Page, name: 'Plan' | 'Results') {
  await planShown(page)
  const tab = page.getByRole('tab', { name, exact: true })
  // Asked of the window, because after a resize the tabs take a moment to appear.
  if (page.viewportSize()!.width < 1024) await tab.click()
}

/** A clock that runs, so that the chart can finish drawing. */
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

const section = (page: Page) => page.getByRole('region', { name: 'Property', exact: true })
const rows = (page: Page) => section(page).getByRole('listitem')
const editButton = (page: Page, name: string) =>
  section(page).getByRole('button', { name: `Edit ${name}`, exact: true })
const row = (page: Page, name: string) =>
  rows(page).filter({ has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
const addButton = (page: Page) => section(page).getByRole('button', { name: 'Add property' })
const form = (page: Page) => section(page).locator('form')
const field = (page: Page, label: string) => form(page).getByLabel(label, { exact: true })
const formButton = (page: Page, name: string) => form(page).getByRole('button', { name, exact: true })
const changes = (page: Page) => form(page).getByRole('radiogroup', { name: 'How the value changes' })
const change = (page: Page, name: string) => changes(page).getByRole('radio', { name, exact: true })
const dialog = (page: Page, title: string) => page.getByRole('alertdialog', { name: title })

async function fillCar(page: Page, name = 'Car', rate = '-15') {
  await addButton(page).click()
  await field(page, 'Type').selectOption('vehicle')
  await field(page, 'Name').fill(name)
  await field(page, 'Value today').fill('30000')
  await change(page, 'Custom rate').click()
  await field(page, 'Change per year').fill(rate)
}

async function save(page: Page) {
  await formButton(page, 'Save property').click()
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

async function secondTab(context: BrowserContext) {
  const page = await context.newPage()
  await open(page)
  await showSide(page, 'Plan')
  return page
}

async function expectLeft(page: Page, notIn = '') {
  await showSide(page, 'Results')
  await expect(sentence(page, 'Your money lasts until age 95.')).toBeVisible()
  await expect(sentence(page, `About $392,000 in cash and investments would be left at age 95.${notIn}`)).toBeVisible()
}

test('adds a car, which the row, the table and the chart show', async ({ page }) => {
  await openPlan(page)
  await expectLeft(page)
  await showSide(page, 'Plan')
  await expect(section(page).getByRole('heading', { name: 'No property' })).toBeVisible()
  await expect(sentence(page, EMPTY)).toBeVisible()

  await addButton(page).click()
  await expect(field(page, 'Type')).toHaveValue('')
  await expect(field(page, 'Type')).toBeFocused()
  await expect(field(page, 'Name')).toHaveValue('')
  await expect(changes(page).getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(field(page, 'Change per year')).toHaveCount(0)
  await field(page, 'Type').selectOption('home')
  await expect(field(page, 'Name')).toHaveValue('Home you live in')
  await field(page, 'Type').selectOption('vehicle')
  await expect(field(page, 'Name')).toHaveValue('Car or other vehicle')
  await expect(field(page, 'Type')).toHaveAccessibleDescription('What you could sell it for today.')
  await field(page, 'Name').fill('Car')
  await field(page, 'Type').selectOption('other')
  await expect(field(page, 'Name')).toHaveValue('Car')
  await field(page, 'Type').selectOption('vehicle')
  await field(page, 'Value today').fill('30000')
  await change(page, 'Custom rate').click()
  await expect(field(page, 'Change per year')).toHaveAccessibleDescription(
    'Use a minus sign for a value that falls, such as a car.',
  )
  await expect(field(page, 'Change per year')).toHaveAttribute('inputmode', 'text')
  await field(page, 'Change per year').fill('-15')
  await save(page)

  await expect(addButton(page)).toBeFocused()
  await expect(row(page, 'Car')).toContainText('$30,000')
  await expect(row(page, 'Car')).toContainText('Car or other vehicle')
  await expect(row(page, 'Car')).toContainText('Changes: -15% a year')
  expect(await storedProperties(page)).toEqual([
    expect.objectContaining({
      kind: 'vehicle',
      name: 'Car',
      valueCents: 3_000_000,
      change: { kind: 'custom', rate: -0.15 },
      balanceMonth: '2027-01',
    }),
  ])

  await page.reload()
  await showSide(page, 'Plan')
  await expect(row(page, 'Car')).toContainText('Changes: -15% a year')
  await expectLeft(page, ' Property is not in this figure.')
  const table = page.getByRole('region', { name: /^Year by year/ })
  await expect(table.getByRole('columnheader', { name: 'Property', exact: true })).toBeVisible()
  // $30,000 less 15% after a year is $25,500, which is $24,878 in today's dollars at 2.5% inflation.
  await expect(table.getByRole('row', { name: /^2027 / })).toContainText('$24,878')
  const legend = page.getByRole('heading', { level: 2, name: /^Net worth/ }).locator('xpath=following-sibling::ul')
  await expect(legend.getByRole('listitem').filter({ hasText: 'Property' })).toBeVisible()
})

test('saves nothing until a change rule is chosen, and keeps the rate in range', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)

  await addButton(page).click()
  await formButton(page, 'Save property').click()
  await expect(field(page, 'Type')).toBeFocused()
  await expect(field(page, 'Type')).toHaveAccessibleDescription('Choose a type.')
  await expect(field(page, 'Name')).toHaveAccessibleDescription('Enter name.')
  await expect(field(page, 'Value today')).toHaveAccessibleDescription('Enter value.')
  await expect(sentence(page, CHOOSE_CHANGE)).toBeVisible()

  await field(page, 'Type').selectOption('vehicle')
  await field(page, 'Value today').fill('30000')
  await formButton(page, 'Save property').click()
  await expect(change(page, 'Follows inflation')).toBeFocused()
  await expect(sentence(page, CHOOSE_CHANGE)).toBeVisible()

  await change(page, 'Custom rate').click()
  await expect(sentence(page, CHOOSE_CHANGE)).toHaveCount(0)
  for (const rate of ['', '-50.01', '50.01', 'some']) {
    await field(page, 'Change per year').fill(rate)
    await formButton(page, 'Save property').click()
    await expect(sentence(page, CHANGE_RANGE)).toBeVisible()
  }
  expect(await storedRecords(page)).toBe(before)

  await field(page, 'Change per year').fill('-50')
  await save(page)
  expect((await storedProperties(page))[0]!.change).toEqual({ kind: 'custom', rate: -0.5 })
})

test('edits and deletes a property, asking first', async ({ page }) => {
  await openPlan(page)
  await fillCar(page)
  await save(page)

  await editButton(page, 'Car').click()
  await expect(field(page, 'Type')).toHaveValue('vehicle')
  await expect(field(page, 'Value today')).toHaveValue('30,000')
  await expect(change(page, 'Custom rate')).toBeChecked()
  await expect(field(page, 'Change per year')).toHaveValue('-15')
  await change(page, 'Stays the same').click()
  await save(page)
  await expect(row(page, 'Car')).toContainText('Changes: stays the same')

  await editButton(page, 'Car').click()
  await change(page, 'Follows inflation').click()
  await save(page)
  await expect(row(page, 'Car')).toContainText('Changes: follows inflation')

  await editButton(page, 'Car').click()
  await formButton(page, 'Delete property').click()
  const asked = dialog(page, 'Delete Car?')
  await expect(asked).toContainText(DELETE_BODY)
  await asked.getByRole('button', { name: 'Keep it' }).click()
  await expect(asked).toHaveCount(0)
  await formButton(page, 'Delete property').click()
  await asked.getByRole('button', { name: 'Delete property', exact: true }).click()

  await expect(rows(page)).toHaveCount(0)
  await expect(addButton(page)).toBeFocused()
  await expect(sentence(page, EMPTY)).toBeVisible()
  expect(await storedProperties(page)).toEqual([])
})

test('keeps every typed value when the write fails', async ({ page }) => {
  await openPlan(page)
  const before = await storedRecords(page)
  await fillCar(page)
  await failWrites(page)

  await formButton(page, 'Save property').click()

  await expect(sentence(page, NOT_SAVED)).toBeVisible()
  await expect(field(page, 'Name')).toHaveValue('Car')
  await expect(field(page, 'Value today')).toHaveValue('30,000')
  await expect(field(page, 'Change per year')).toHaveValue('-15')
  expect(await storedRecords(page)).toBe(before)

  await restoreWrites(page)
  await save(page)
  expect(await storedProperties(page)).toHaveLength(1)
})

test('keeps the entry when another tab saved first', async ({ context, page }) => {
  await openPlan(page)
  await fillCar(page)
  await save(page)
  const other = await secondTab(context)

  await page.bringToFront()
  await editButton(page, 'Car').click()
  await field(page, 'Value today').fill('28,000')
  await other.bringToFront()
  await editButton(other, 'Car').click()
  await field(other, 'Name').fill('Truck')
  await save(other)

  await page.bringToFront()
  await formButton(page, 'Save property').click()
  await expect(sentence(page, ELSEWHERE)).toBeVisible()
  await expect(field(page, 'Value today')).toHaveValue('28,000')
  expect((await storedProperties(page))[0]).toMatchObject({ name: 'Truck', valueCents: 3_000_000 })

  await formButton(page, 'Discard my changes and reload').click()
  await expect(field(page, 'Name')).toHaveValue('Truck')
  await field(page, 'Value today').fill('28,000')
  await save(page)
  expect((await storedProperties(page))[0]).toMatchObject({ name: 'Truck', valueCents: 2_800_000 })
})

test('does not let a home pay for spending', async ({ page }) => {
  await openPlan(page, { ...SAVINGS, cash: '0', investments: '0' })
  await addButton(page).click()
  await field(page, 'Type').selectOption('home')
  await field(page, 'Value today').fill('400,000')
  await change(page, 'Follows inflation').click()
  await save(page)

  await showSide(page, 'Results')
  await expect(page.getByText(/^Money runs short in January 2027/)).toBeVisible()
})

test('passes the accessibility and layout checks, empty, filled in and with a long name', async ({ context, page }) => {
  await openPlan(page)
  await expect(sentence(page, EMPTY)).toBeVisible()
  await checkScreen(page)

  await fillCar(page)
  await formButton(page, 'Save property').scrollIntoViewIfNeeded()
  await checkScreen(page)
  await formButton(page, 'Save property').click()
  await expect(form(page)).toHaveCount(0)

  await addButton(page).click()
  await formButton(page, 'Save property').click()
  await expect(sentence(page, CHOOSE_CHANGE)).toBeVisible()
  await checkScreen(page)

  const name = 'Honorificabilitudinitatibus'.repeat(3).slice(0, 60)
  const plan = await storedPlan(page)
  const other = await otherTab(context)
  const [car] = plan.properties
  await writePlan(other, { ...plan, revision: plan.revision + 1, properties: [{ ...car!, name }] }, CURRENT_DATABASE)
  await other.close()
  await page.reload()
  await showSide(page, 'Plan')
  await expect(row(page, name)).toContainText(name)
  await checkScreen(page)
})
