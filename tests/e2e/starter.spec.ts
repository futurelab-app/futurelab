import type { Locator, Page } from '@playwright/test'
import { DATA_FACTS } from '../../src/shared/dataFacts'
import { otherTab, storedRecords } from './database'
import { expect, test } from './fixtures'
import { answer, ANSWERS, RESULT, submit } from './starter'

const LABELS = [
  'Birth month',
  'Birth year',
  'Retirement age',
  'Cash balance',
  'Investment balance',
  'Yearly income before tax',
  'Yearly spending',
]
const BIRTH_YEAR_ERROR = 'Enter a birth year from 1927 to 2011.'
const AGE_ERROR = 'Enter a whole age from 16 to 100.'
const NOT_SAVED =
  'Your plan was not saved. Free up device storage or check that site storage is allowed, then try again.'

const field = (page: Page, label: string) => page.getByLabel(label)
const button = (page: Page) => page.getByRole('button', { name: 'Show my projection' })

/** The box a person sees around a field, which includes the currency sign of a money field. */
const box = (page: Page, label: string) =>
  field(page, label).locator(
    'xpath=ancestor-or-self::*[@data-slot="input-group" or self::select or self::input][last()]',
  )

const style = (target: Locator, property: string) =>
  target.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

async function expectError(page: Page, label: string, message: string) {
  await expect(field(page, label)).toHaveAttribute('aria-invalid', 'true')
  // A helper and an error both describe the field, the error last.
  await expect(field(page, label)).toHaveAccessibleDescription(new RegExp(`${message.replace(/[.$]/g, '\\$&')}$`))
  const error = page.locator(`[id="${await field(page, label).getAttribute('id')}-error"]`)
  await expect(error).toBeVisible()
  await expect(error).toHaveText(message)
}

async function expectValid(page: Page, label: string) {
  await expect(field(page, label)).toHaveAttribute('aria-invalid', 'false')
}

async function storedPlans(page: Page) {
  return JSON.parse(await storedRecords(page)) as { accounts: { name: string; openingCents: number }[] }[]
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Start with made-up numbers' })).toBeVisible()
})

test('says where the data lives before the first question, also on the narrowest screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const about = page.getByRole('region', { name: 'Your data stays on this device', exact: true })

  await expect(about.getByRole('heading', { level: 3 })).toBeVisible()
  await expect(about.getByRole('listitem')).toHaveText([...DATA_FACTS])

  const first = (await box(page, 'Birth month').boundingBox())!
  for (const fact of await about.getByRole('listitem').all()) {
    await expect(fact).toBeVisible()
    const { x, y, width, height } = (await fact.boundingBox())!
    expect(y + height).toBeLessThanOrEqual(first.y)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(320)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})

test('starts blank, and a blank submit stores nothing and names every missing answer', async ({ page }) => {
  await expect(
    page.getByText('Six answers are enough for a first projection. You can change everything later.'),
  ).toBeVisible()
  for (const label of LABELS) await expect(field(page, label)).toHaveValue('')
  await expect(field(page, 'Yearly income before tax')).toHaveAccessibleDescription(
    'Taxes are not modeled yet, so results look better than real life.',
  )
  await expect(field(page, 'Yearly spending')).toHaveAccessibleDescription('Do not include taxes.')

  await submit(page)

  await expectError(page, 'Birth month', 'Enter birth month.')
  await expectError(page, 'Birth year', 'Enter birth year.')
  await expectError(page, 'Retirement age', 'Enter retirement age.')
  await expectError(page, 'Cash balance', 'Enter cash balance.')
  await expectError(page, 'Investment balance', 'Enter investment balance.')
  await expectError(page, 'Yearly income before tax', 'Enter yearly income.')
  await expectError(page, 'Yearly spending', 'Enter yearly spending.')
  await expect(field(page, 'Birth month')).toBeFocused()
  expect(await storedPlans(page)).toEqual([])
})

test('keeps the label of the first wrong answer in view, below the notice', async ({ page }) => {
  const { width } = page.viewportSize()!
  const notice = page.getByText('Not ready for real data. Use made-up numbers.')

  // Where the field lands depends on the fonts and the window, so one height proves little.
  for (const height of [480, 560, 660, 760, 880]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await submit(page)

    await expect(field(page, 'Birth month')).toBeFocused()
    await expect
      .poll(async () => {
        const label = (await page.locator('label[for="birthMonth"]').boundingBox())!
        const above = (await notice.boundingBox())!
        return label.y - above.y - above.height
      })
      .toBeGreaterThanOrEqual(0)
    await expect(page.locator('label[for="birthMonth"]')).toBeInViewport({ ratio: 1 })
  }
})

test('says what is wrong with each answer, and stops saying it once the answer is right', async ({ page }) => {
  await answer(page, {
    birthMonth: 'December',
    birthYear: '1800',
    retirementAge: '15',
    cash: '1,00',
    investments: '-5',
    income: '1000000000000.01',
    spending: '',
  })
  // Nothing is judged before the first submit, not even the year when the month changes.
  await field(page, 'Birth month').selectOption({ label: 'January' })
  await field(page, 'Birth month').selectOption({ label: 'December' })
  await expectValid(page, 'Birth year')
  await submit(page)

  await expectError(page, 'Birth year', BIRTH_YEAR_ERROR)
  await expectError(page, 'Retirement age', AGE_ERROR)
  await expectError(page, 'Cash balance', 'Enter an amount such as 5,000.')
  await expectError(page, 'Investment balance', 'Enter zero or more.')
  await expectError(page, 'Yearly income before tax', 'Enter an amount up to $1 trillion.')
  await expectError(page, 'Yearly spending', 'Enter yearly spending.')
  await expectValid(page, 'Birth month')
  await expect(field(page, 'Birth year')).toBeFocused()
  expect(await storedPlans(page)).toEqual([])

  // Born December 2011, someone is still 15 in January 2027.
  await field(page, 'Birth year').fill('2011')
  await expectError(page, 'Birth year', BIRTH_YEAR_ERROR)
  await field(page, 'Birth month').selectOption({ label: 'January' })
  await expectValid(page, 'Birth year')
  await expect(page.getByText(BIRTH_YEAR_ERROR, { exact: true })).toHaveCount(0)

  for (const [label, wrong, right] of [
    ['Retirement age', '67.5', '67'],
    ['Cash balance', '12abc', '5,000'],
    ['Investment balance', '1e5', '0'],
    ['Yearly income before tax', '.', '0'],
    ['Yearly spending', '-1', '12,000'],
  ] as const) {
    await field(page, label).fill(wrong)
    await expect(field(page, label)).toHaveAttribute('aria-invalid', 'true')
    await field(page, label).fill(right)
    await expectValid(page, label)
  }
})

test('writes a typed amount out on leaving the field, and keeps the largest one to the cent', async ({ page }) => {
  await answer(page, { ...ANSWERS, cash: '1000000000000', investments: '$5000.5', spending: '1.005' })
  await field(page, 'Yearly spending').blur()

  await expect(field(page, 'Cash balance')).toHaveValue('1,000,000,000,000')
  await expect(field(page, 'Investment balance')).toHaveValue('5,000.50')
  await expect(field(page, 'Yearly spending')).toHaveValue('1.01')

  await submit(page)

  await expect(button(page)).toHaveCount(0)
  const [plan] = await storedPlans(page)
  expect(plan!.accounts.map((account) => account.openingCents)).toEqual([100_000_000_000_000, 500_050])
})

test('says that the plan was not saved, keeps every entry and saves on a second try', async ({ page }) => {
  await answer(page, ANSWERS)
  await page.evaluate(() => {
    const { add, put } = IDBObjectStore.prototype
    const full = () => {
      throw new DOMException('No room', 'QuotaExceededError')
    }
    IDBObjectStore.prototype.add = full
    IDBObjectStore.prototype.put = full
    Object.assign(window, { makeRoom: () => Object.assign(IDBObjectStore.prototype, { add, put }) })
  })

  await submit(page)

  await expect(page.getByRole('alert')).toHaveText(NOT_SAVED)
  const alert = (await page.getByRole('alert').boundingBox())!
  expect(alert.y + alert.height).toBeLessThanOrEqual((await button(page).boundingBox())!.y)
  await expect(field(page, 'Birth month')).toHaveValue('1')
  for (const [label, value] of [
    ['Birth year', ANSWERS.birthYear],
    ['Retirement age', ANSWERS.retirementAge],
    ['Cash balance', ANSWERS.cash],
    ['Investment balance', ANSWERS.investments],
    ['Yearly income before tax', ANSWERS.income],
    ['Yearly spending', ANSWERS.spending],
  ] as const) {
    await expect(field(page, label)).toHaveValue(value)
  }
  expect(await storedPlans(page)).toEqual([])

  await page.evaluate(() => (window as unknown as { makeRoom(): void }).makeRoom())
  await submit(page)

  await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('shows that it is saving, and takes no second submit meanwhile', async ({ context, page }) => {
  const other = await otherTab(context)
  // A write of its own, kept going, so that the app's write has to wait behind it.
  await other.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('futurelab')
        request.onsuccess = () => {
          const store = request.result.transaction('plans', 'readwrite').objectStore('plans')
          let held = true
          const keep = () => {
            if (held) store.count().onsuccess = keep
            else request.result.close()
          }
          Object.assign(window, { release: () => (held = false) })
          keep()
          resolve()
        }
      }),
  )
  await page.bringToFront()
  await answer(page, ANSWERS)
  await submit(page)

  await expect(page.getByRole('button', { name: 'Creating your plan…' })).toBeDisabled()

  await other.evaluate(() => (window as unknown as { release(): void }).release())
  await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
})

test('can be filled in and sent with the keyboard alone', async ({ page, browserName }) => {
  const next = () => page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

  await next()
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused()
  await next()
  await expect(field(page, 'Birth month')).toBeFocused()
  await page.keyboard.type('Jan')
  await expect(field(page, 'Birth month')).toHaveValue('1')
  for (const [label, value] of [
    ['Birth year', ANSWERS.birthYear],
    ['Retirement age', ANSWERS.retirementAge],
    ['Cash balance', ANSWERS.cash],
    ['Investment balance', ANSWERS.investments],
    ['Yearly income before tax', ANSWERS.income],
    ['Yearly spending', ANSWERS.spending],
  ] as const) {
    await next()
    await expect(field(page, label)).toBeFocused()
    await page.keyboard.type(value)
  }
  await page.keyboard.press('Enter')

  await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
})

test('draws every control the same height, and marks focus and errors on the whole field', async ({
  page,
  isMobile,
}) => {
  const heights: number[] = []
  for (const label of LABELS) heights.push((await box(page, label).boundingBox())!.height)
  expect(heights).toEqual(LABELS.map(() => (isMobile ? 44 : 36)))

  await field(page, 'Cash balance').focus()
  await expect.poll(() => style(box(page, 'Cash balance'), 'outline-style')).toBe('solid')
  expect(await style(box(page, 'Cash balance'), 'outline-width')).toBe('2px')
  expect(await style(field(page, 'Cash balance'), 'outline-style')).toBe('none')
  await field(page, 'Retirement age').focus()
  expect(await style(field(page, 'Retirement age'), 'outline-style')).toBe('solid')
  expect(await style(box(page, 'Cash balance'), 'outline-style')).toBe('none')

  await submit(page)
  await expect(field(page, 'Cash balance')).toHaveAttribute('aria-invalid', 'true')
  for (const label of LABELS) {
    await expect.poll(() => style(box(page, label), 'border-top-color')).toBe('rgb(179, 38, 30)')
  }
})

test('keeps inputs on the raised surface in the dark theme, with errors marked in full', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })

  for (const label of LABELS) {
    await expect.poll(() => style(box(page, label), 'background-color')).toBe('rgb(38, 34, 46)')
  }
  await submit(page)
  for (const label of LABELS) {
    await expect.poll(() => style(box(page, label), 'border-top-color')).toBe('rgb(245, 154, 147)')
  }
})

test('fits 320px when filled with very long entries and errors', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const long = '9'.repeat(60)
  await answer(page, {
    birthMonth: 'September',
    birthYear: long,
    retirementAge: long,
    cash: long,
    investments: long,
    income: long,
    spending: long,
  })
  await submit(page)

  await expectError(page, 'Yearly income before tax', 'Enter an amount up to $1 trillion.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  for (const label of LABELS) {
    const { x, width } = (await box(page, label).boundingBox())!
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(320)
  }
})

const restore = (page: Page) => page.getByRole('button', { name: 'Restore a backup file', exact: true })

test('offers a restore below the submit button, and keeps the entries when the file is refused', async ({ page }) => {
  await answer(page, ANSWERS)
  expect((await restore(page).boundingBox())!.y).toBeGreaterThan((await button(page).boundingBox())!.y)

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), restore(page).click()])
  await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('made-up notes') })
  await expect(page.getByRole('heading', { name: 'This is not a FutureLab backup', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close restore' }).click()

  await expect(restore(page)).toBeFocused()
  await expect(field(page, 'Cash balance')).toHaveValue(ANSWERS.cash)
  expect(await storedPlans(page)).toEqual([])
})

test('holds a restore back while the form in another tab is half filled', async ({ context, page }) => {
  const second = await context.newPage()
  await second.goto('./')
  await second.getByLabel('Yearly spending').fill('9,000')

  await restore(page).click()

  await expect(page.getByText('Another FutureLab tab has unsaved changes. Save them there first.')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Restore a backup' })).toHaveCount(0)
})
