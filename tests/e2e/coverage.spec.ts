import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { storedRecords, writePlan } from './database'
import { expect, test } from './fixtures'
import { cutOff, openPlan, openStarter, otherTab, SAVINGS, SCREENS, showSide } from './screens'
import { answer, ANSWERS, RESULT, savedPlan, submit } from './starter'

declare global {
  interface Window {
    lockPlans?: (database: IDBDatabase) => void
    releasePlan?: () => void
    busySeen?: boolean
    sameDocument?: boolean
    changedSince?: boolean
    focusedBefore?: Element | null
    scrolledBefore?: number
  }
}

/** A test that covers a state: its file under `tests`, and its title or the fixed start of it. */
type Test = [file: string, title: string]

const e2e = (file: string, title: string): Test => [`e2e/${file}.spec.ts`, title]
const unit = (file: string, title: string): Test => [`unit/${file}`, title]
const here = (title: string) => e2e('coverage', title)

const PLACEHOLDERS = 'holds placeholders until the plan has loaded'
const PLAN_TEXT = 'wraps long text on the plan side, and keeps long numbers inside their fields'
const SAVING = 'shows that an item is being saved, and takes no second press meanwhile'
const MANY = 'lists thirty incomes and thirty expenses, all of them, within reach'
const NO_BUSY = 'recalculates at once, with no busy state'
const LAST_WORDS = 'wraps the toasts and the framed screen'
const FITS = e2e('accessibility', 'fits 320px with text twice as large')
const LIST_SKELETON = unit('ItemForm.test.tsx', 'shows two rows of placeholders while it loads')
const AS_SAVED = e2e('autosave', 'an invalid or empty value says so, and changes neither')
const WRITE_FAILS = unit('AutosaveField.test.tsx', 'says that a failed write was not saved, keeps the text and tries')
const NOTE = unit('cashFlowView.test.ts', 'takes the retirement age of the plan it is given')

/** Every screen and part of the app, with each state the interface rules list for it. */
const STATES: Record<string, Record<string, Test[]>> = {
  'notice banner': {
    overflow: [e2e('shell', 'fits a 320px screen with the whole notice on two lines'), FITS],
    'long text': [FITS],
  },
  'header and Settings button': {
    loading: [e2e('settings', 'opens while storage is still opening, with placeholders for the storage rows')],
    error: [e2e('settings', 'offers only theme and version when storage cannot be opened')],
    overflow: [FITS],
    'long text': [FITS],
  },
  'starter form': {
    empty: [e2e('starter', 'starts blank, and a blank submit stores nothing and names every missing answer')],
    loading: [e2e('starter', 'shows that it is saving, and takes no second submit meanwhile')],
    error: [
      e2e('starter', 'says what is wrong with each answer, and stops saying it once the answer is right'),
      e2e('starter', 'says that the plan was not saved, keeps every entry and saves on a second try'),
    ],
    partial: [e2e('starter', 'starts blank, and a blank submit stores nothing')],
    'long text': [e2e('starter', 'fits 320px when filled with very long entries and errors')],
  },
  'About you': {
    empty: [e2e('autosave', 'an age out of range says so, and saves nothing')],
    loading: [here(PLACEHOLDERS)],
    error: [e2e('autosave', 'an age out of range says so, and saves nothing'), WRITE_FAILS],
    partial: [e2e('autosave', 'saves the birth month and year together, only when both are valid')],
    'long text': [here(PLAN_TEXT)],
  },
  'value saved as you go': {
    empty: [AS_SAVED],
    loading: [here(PLACEHOLDERS)],
    error: [AS_SAVED, WRITE_FAILS],
    partial: [unit('AutosaveField.test.tsx', 'saves a valid value 500 ms after the last key, and not before')],
    'long text': [here(PLAN_TEXT)],
  },
  'accounts list': {
    empty: [
      e2e('accounts', 'deletes an account once confirmed, and updates the projection'),
      e2e('accounts', 'keeps one cash account, and moves the unspent income badge to the next'),
    ],
    loading: [LIST_SKELETON, here(PLACEHOLDERS)],
    error: [
      e2e('accounts', 'keeps every typed value when the write fails'),
      e2e('accounts', 'says so when the account could not be deleted'),
    ],
    populated: [e2e('accounts', 'gives an account its own return or fee, and follows the plan when left blank')],
    partial: [e2e('accounts', 'shows cash at 0%, a zero balance as $0, and which account takes unspent income')],
    overflow: [e2e('accounts', 'scrolls a list of 30 accounts, and stays usable after a delete at the end')],
    'zero, one or many': [
      e2e('accounts', 'keeps one cash account, and moves the unspent income badge to the next'),
      e2e('accounts', 'scrolls a list of 30 accounts'),
    ],
  },
  'income list': {
    empty: [e2e('cash-flows', 'shows the empty state, takes a one-time income and deletes it')],
    loading: [LIST_SKELETON, here(PLACEHOLDERS)],
    error: [e2e('cash-flows', 'leaves the row unchanged when a save or a delete fails')],
    populated: [e2e('cash-flows', 'adds an income, which reaches the projection only on Save')],
    partial: [NOTE, e2e('cash-flows', 'moves every income that ends at retirement with the retirement age')],
    overflow: [
      e2e('cash-flows', 'wraps a long name and phrase on the narrowest screen'),
      e2e('cash-flows', 'keeps an amount in one piece on the narrowest screen'),
    ],
    'zero, one or many': [
      e2e('cash-flows', 'shows the empty state, takes a one-time income and deletes it'),
      here(MANY),
    ],
  },
  'expenses list': {
    empty: [e2e('cash-flows', 'takes every frequency, and shows the empty state once all are deleted')],
    loading: [LIST_SKELETON, here(PLACEHOLDERS)],
    error: [e2e('cash-flows', 'leaves the row unchanged when a save or a delete fails')],
    populated: [e2e('cash-flows', 'starts a new expense as "Other" per month, to the end of the plan')],
    partial: [NOTE],
    overflow: [e2e('cash-flows', 'wraps a long name and phrase on the narrowest screen')],
    'zero, one or many': [
      e2e('cash-flows', 'takes every frequency, and shows the empty state once all are deleted'),
      here(MANY),
    ],
  },
  assumptions: {
    empty: [e2e('autosave', 'every assumption starts filled in, marked as default, with its reason'), AS_SAVED],
    loading: [here(PLACEHOLDERS)],
    error: [AS_SAVED, WRITE_FAILS],
    partial: [unit('AutosaveField.test.tsx', 'keeps an untouched growth with inflation, and a changed one where it')],
    'long text': [here(PLAN_TEXT)],
  },
  'item form': {
    empty: [
      e2e('accounts', 'adds an account, which reaches the projection only on Save'),
      e2e('cash-flows', 'starts a new income as a salary per month, from now until retirement'),
    ],
    loading: [here(SAVING)],
    error: [
      e2e('accounts', 'reports wrong entries on Save, and focuses the first'),
      e2e('accounts', 'keeps every typed value when the write fails'),
      e2e('accounts', 'keeps the entry when another tab saved first'),
    ],
    partial: [e2e('accounts', 'adds an account, which reaches the projection only on Save')],
    'long text': [here(PLAN_TEXT)],
  },
  'start and end editor': {
    empty: [unit('DateRefEditor.test.tsx', 'starts "On a date" and "At an age" blank, and refuses them left blank')],
    loading: [unit('DateRefEditor.test.tsx', 'cannot be changed while the form saves')],
    error: [
      unit('DateRefEditor.test.tsx', 'says which ages are left, and clears the error once the age will do'),
      e2e('cash-flows', 'reports wrong entries on Save, and focuses the first'),
    ],
    partial: [unit('DateRefEditor.test.tsx', 'starts "On a date" and "At an age" blank, and refuses them left blank')],
    'long text': [e2e('cash-flows', 'wraps a long name and phrase on the narrowest screen')],
  },
  'dollar switch': {
    loading: [here(PLACEHOLDERS)],
    error: [e2e('results', "blocked storage gives today's dollars, says nothing, and the switch still works")],
    'long text': [e2e('results', 'at 320px the two choices are both on screen and the page does not scroll sideways')],
  },
  'verdict and compact verdict': {
    loading: [here(PLACEHOLDERS)],
    error: [e2e('layout', 'shows the results error in place of every result, and keeps the plan side')],
    overflow: [e2e('layout', 'fits 320px without sideways scrolling, spending'), FITS],
    'long text': [e2e('layout', 'fits 320px without sideways scrolling, spending')],
  },
  'storage screens and read-only notice': {
    loading: [e2e('storage', 'says that storage cannot be opened, and a retry works once it can')],
    error: [e2e('storage', 'leaves a damaged plan exactly as it was')],
    overflow: [FITS],
    'long text': [e2e('storage', 'says that storage cannot be opened, and a retry works once it can'), FITS],
  },
  'projection chart': {
    empty: [e2e('chart', 'with nothing entered says so, in a box of the same height')],
    loading: [e2e('chart', 'holds its place while its code arrives')],
    error: [
      e2e('chart', 'says when its code cannot be loaded, offers a reload and leaves the table'),
      e2e('chart', 'says when it cannot be drawn, and leaves the table'),
    ],
    populated: [
      e2e('chart', 'draws both areas in the colors of the theme, under the verdict and over the table'),
      unit('chartView.test.ts', 'put retirement in the first month and the shortfall in December 2028'),
    ],
  },
  'year and month table': {
    empty: [e2e('results', 'shows no table with nothing entered')],
    loading: [here(PLACEHOLDERS)],
    error: [e2e('results', 'turns the switch off and shows no table or notes when there are no results')],
    populated: [e2e('results', 'opens years in place, and they stay open and in order across a switch and a change')],
    partial: [e2e('results', 'labels a first and a last year that are not full')],
    overflow: [e2e('results', 'scrolls sideways inside its own region, with the years staying put, at 320px')],
    'zero, one or many': [
      e2e('results', 'says "1 month" for a single month'),
      e2e('results', 'shows every row of a plan longer than 80 years'),
    ],
  },
  'how this is calculated': {
    overflow: [e2e('results', 'says how it is calculated and what is left out, opened by keyboard')],
    'long text': [e2e('results', 'wraps the notes at a comfortable width')],
  },
  'results error': {
    loading: [here(NO_BUSY)],
    error: [
      e2e('layout', 'shows the results error in place of every result, and keeps the plan side'),
      unit('resultsPanel.test.tsx', 'say that the saved plan is unchanged, offer a reload and show no verdict'),
    ],
    overflow: [FITS],
    'long text': [FITS],
  },
  'update bar': {
    loading: [e2e('updates', 'says when the update does not finish, keeps working, and can try again')],
    error: [e2e('updates', 'says when the update does not finish, keeps working, and can try again')],
    'long text': [e2e('updates', 'on a narrow screen the buttons sit below the text, and the bar covers nothing')],
  },
  'Settings dialog': {
    // No empty state: every setting always has a value.
    loading: [e2e('settings', 'shows a placeholder while the storage answer is unknown')],
    error: [
      e2e('settings', 'waits for a tab that holds the data, saying nothing until it is done'),
      e2e('settings', 'says in Settings that deleting failed, and changes nothing'),
    ],
    partial: [e2e('settings', 'shows written steps when the browser offers no install button')],
    overflow: [e2e('settings', 'wraps at 320px with text twice as large, and cuts nothing off')],
    'long text': [e2e('settings', 'wraps at 320px with text twice as large, and cuts nothing off'), FITS],
  },
  'confirmation dialogs': {
    loading: [e2e('delete-all', 'is busy while deleting, and cannot be cancelled then')],
    error: [
      e2e('delete-all', 'says where it began that deleting failed, and works on another try'),
      e2e('accounts', 'says so when the account could not be deleted'),
    ],
    'long text': [e2e('delete-all', 'wraps a long title, with the safe choice first on a narrow screen')],
  },
  'toasts and framed screen': {
    overflow: [here(LAST_WORDS)],
    'long text': [here(LAST_WORDS)],
  },
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a file declares a test with that title. */
function declares(file: string, title: string): boolean {
  const source = readFileSync(resolve('tests', file), 'utf8')
  // A test of this file is declared with a constant.
  const constant = new RegExp(`const (\\w+) = '${escaped(title)}'`).exec(source)?.[1]
  if (constant && new RegExp(`\\btest\\(${constant},`).test(source)) return true
  // After `test(`, `it(` or the list of a repeated test, whose title may start with a value.
  return new RegExp(`(?:\\b(?:test|it)|\\))\\(\\s*(?:['"]|\`(?:\\$\\{[^}]+\\} )?)${escaped(title)}`).test(source)
}

test('names a test for every state of every screen', () => {
  const states = Object.entries(STATES).flatMap(([surface, listed]) =>
    Object.entries(listed).map(([state, tests]) => ({ name: `${surface}, ${state}`, tests })),
  )

  expect(states).toHaveLength(98)
  expect(states.filter(({ tests }) => !tests.length).map(({ name }) => name)).toEqual([])
  const missing = states.flatMap(({ name, tests }) =>
    tests.filter(([file, title]) => !declares(file, title)).map(([file, title]) => `${name}: ${file} "${title}"`),
  )
  expect(missing).toEqual([])
})

/** Keeps a write open on the plan table, so that every later read and write waits for `releasePlan`. */
function lockPlans(database: IDBDatabase) {
  let held = true
  window.releasePlan = () => (held = false)
  const store = database.transaction('plans', 'readwrite').objectStore('plans')
  const spin = () => {
    if (held) store.count().onsuccess = spin
  }
  spin()
}

test(PLACEHOLDERS, async ({ page, context }) => {
  const other = await otherTab(context)
  await writePlan(other, savedPlan(), 10)
  // The first read says that there is a plan. The next one, for the screen, waits behind a write that stays open.
  // The first transaction is the database library looking at what is there, and the second is that first read.
  await page.addInitScript(`{
    const lockPlans = ${lockPlans.toString()}
    const transaction = IDBDatabase.prototype.transaction
    let count = 0
    IDBDatabase.prototype.transaction = function (...args) {
      const made = transaction.apply(this, args)
      if (this.name === 'futurelab' && ++count === 2) {
        IDBDatabase.prototype.transaction = transaction
        lockPlans(this)
      }
      return made
    }
  }`)
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')

  // The year and month table: its header over six rows.
  await expect(page.getByRole('columnheader', { name: 'Net worth' })).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(7)
  for (const name of ["Today's dollars", 'Future dollars']) {
    await expect(page.getByRole('button', { name })).toBeDisabled()
  }
  await expect(page.getByRole('heading', { name: "Net worth, before tax, in today's dollars" })).toBeVisible()
  await expect(page.getByLabel('Birth month')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Add / })).toHaveCount(0)
  await expect(page.getByText(/\$\d/)).toHaveCount(0)
  // The plan side, which stands beside the results only on a wide screen.
  const wide = page.viewportSize()!.width >= 1024
  await expect(page.locator('main [aria-busy="true"]').first()).toBeVisible({ visible: wide })

  await page.evaluate(() => window.releasePlan!())

  await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
})

test(MANY, async ({ page, context }) => {
  const record = savedPlan()
  const pay = {
    id: 'pay',
    ownerId: record.members[0]!.id,
    name: 'Pay',
    kind: 'other',
    amountCents: 100_000,
    frequency: 'yearly',
    growth: { kind: 'inflation' },
    start: { at: 'planStart' },
    end: { at: 'planEnd' },
  }
  const thirty = <T extends { id: string; name: string }>(item: T) =>
    Array.from({ length: 30 }, (_, index) => ({
      ...item,
      id: `${item.id}-${index}`,
      name: `${item.name} ${index + 1}`,
    }))
  const other = await otherTab(context)
  await writePlan(other, { ...record, incomes: thirty(pay), expenses: thirty(record.expenses[0]!) }, 10)
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Assumptions', exact: true, includeHidden: true })).toBeAttached()
  await showSide(page, 'Plan')

  for (const [section, name] of [
    ['Income', 'Pay'],
    ['Expenses', 'Living expenses'],
  ]) {
    const region = page.getByRole('region', { name: section, exact: true })
    await expect(region.getByRole('listitem')).toHaveCount(30)
    const last = region.getByRole('button', { name: `Edit ${name} 30`, exact: true })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
  }
})

test(SAVING, async ({ page }) => {
  // Given to the page before it loads, because its security policy refuses code made from text later.
  await page.addInitScript(`window.lockPlans = ${lockPlans.toString()}`)
  await openPlan(page)
  await showSide(page, 'Plan')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Bonds')
  await page.getByLabel('Balance', { exact: true }).fill('100')
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const request = indexedDB.open('futurelab')
        request.onsuccess = () => {
          window.lockPlans!(request.result)
          done()
        }
      }),
  )

  await page.getByRole('button', { name: 'Save account' }).click()

  const saving = page.getByRole('button', { name: 'Saving…' })
  await expect(saving).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled()

  await page.evaluate(() => window.releasePlan!())

  await expect(page.getByRole('form')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Edit Bonds' })).toHaveCount(1)
})

test(NO_BUSY, async ({ page }) => {
  await openPlan(page)
  await showSide(page, 'Plan')
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[aria-busy="true"]')) window.busySeen = true
    }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })

  await page.getByLabel('Investment return per year').fill('2')
  await page.getByLabel('Investment return per year').press('Enter')
  await expect.poll(() => storedRecords(page)).toContain('"investmentReturn":{"value":0.02')
  await showSide(page, 'Results')
  await expect(page.getByText(/^Your money lasts|^Money runs short/)).toBeVisible()

  expect(await page.evaluate(() => window.busySeen)).toBeUndefined()
})

const narrowAndLarge = async (page: Page) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  await page.evaluate(() => document.fonts.ready)
}

test(PLAN_TEXT, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openPlan(page)
  await showSide(page, 'Plan')
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  const long = '9'.repeat(40)
  const fields = ['Birth year', 'Retirement age', 'Investment return per year', 'Plan to age']

  for (const label of fields) {
    await page.getByLabel(label, { exact: true }).fill(long)
    await page.getByLabel(label, { exact: true }).blur()
  }
  await expect(page.getByText(/^The projection still uses/)).toHaveCount(fields.length)
  await page.getByRole('button', { name: 'Add income' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Honorificabilitudinitatibus'.repeat(3).slice(0, 60))
  await page.getByLabel('Amount', { exact: true }).fill(long)
  await page.getByRole('button', { name: 'Save income' }).click()
  await expect(page.getByRole('form').getByRole('alert').or(page.locator('#item-amount-error'))).toBeVisible()

  // Each typed number stays in its field, which scrolls.
  for (const label of [...fields, 'Amount']) {
    const box = (await page.getByLabel(label, { exact: true }).boundingBox())!
    expect(box.x + box.width, label).toBeLessThanOrEqual(320)
  }
  expect(await cutOff(page)).toEqual([])
})

test(LAST_WORDS, async ({ page, context }) => {
  // The framed screen first, while no offline copy stands ready to answer the framing address with the app.
  await context.route('**/framing-page', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><iframe src="./" width="320"></iframe>' }),
  )
  await page.goto('./framing-page')
  const framed = page.frameLocator('iframe')
  await expect(framed.getByText("FutureLab doesn't run inside another page.")).toBeVisible()
  await expect(framed.getByRole('button')).toHaveCount(0)
  await framed.locator('html').evaluate((element) => (element.style.fontSize = '200%'))
  expect(await framed.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)

  await openStarter(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Delete all FutureLab data' }).click()
  await page.getByRole('button', { name: 'Delete all data' }).click()
  const toast = page.locator('[data-slot="toast"]').filter({ hasText: 'All FutureLab data was deleted.' })
  await expect(toast).toBeVisible()

  await narrowAndLarge(page)

  const box = (await toast.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  expect(await toast.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
})

/** Words that would speak of a part of the app that does not exist yet. */
const UNFINISHED = /PortfolioLab|MarketLab|TaxLab|coming soon|not yet available|under construction/i

for (const screen of SCREENS) {
  test(`${screen.name} keeps the notice, marks its errors and names nothing unfinished`, async ({ page, context }) => {
    await screen.open(page, context)

    await expect(page.getByText('Not ready for real data. Use made-up numbers.')).toBeVisible()
    // An error is never told by color alone.
    const unmarked = await page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="field-error"], p[role="alert"]')]
        .filter((error) => !error.querySelector('svg') || !error.textContent!.trim())
        .map((error) => error.textContent),
    )
    expect(unmarked).toEqual([])
    const said = await page.evaluate(() =>
      [
        document.body.textContent,
        document.title,
        ...[...document.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((element) =>
          ['aria-label', 'title', 'placeholder'].map((name) => element.getAttribute(name)),
        ),
      ].join(' '),
    )
    expect(said).not.toMatch(UNFINISHED)
    // There is one page, so there is nothing to link to.
    await expect(page.locator('a[href]')).toHaveCount(0)
  })
}

const PRESSABLE = 'button, [role="button"], [role="tab"], summary'

/** The buttons a person can press now, by name, leaving out the choice of a set that is already made. */
const pressable = (page: Page) =>
  page.evaluate((selector) => {
    const usable = [...document.querySelectorAll(selector)].filter(
      (button) =>
        // Base UI's focus guards are buttons only to VoiceOver, and move focus on as soon as they get it.
        !button.matches('[data-base-ui-focus-guard]') &&
        !button.closest('[inert], [aria-hidden="true"]') &&
        !button.matches(':disabled, [aria-disabled="true"], [aria-pressed="true"], [aria-selected="true"]') &&
        button.checkVisibility(),
    )
    return usable.map((button) => (button.getAttribute('aria-label') ?? button.textContent!).trim())
  }, PRESSABLE)

/** Waits until the page has stopped changing by itself, so that a late chart or message is not taken for an answer. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const done = () => {
          observer.disconnect()
          resolve()
        }
        let timer = setTimeout(done, 300)
        const observer = new MutationObserver(() => {
          clearTimeout(timer)
          timer = setTimeout(done, 300)
        })
        observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true })
      }),
  )

/** Presses the button of that name, and says whether anything came of it. */
async function hasEffect(page: Page, name: string): Promise<boolean> {
  // With nothing focused, any move of the focus is the button's doing.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await settled(page)
  await page.evaluate(
    ([selector, wanted]) => {
      const button = [...document.querySelectorAll<HTMLElement>(selector!)].find(
        (each) =>
          !each.closest('[inert], [aria-hidden="true"]') &&
          (each.getAttribute('aria-label') ?? each.textContent!).trim() === wanted,
      )!
      button.dataset.underTest = ''
      window.sameDocument = true
      window.changedSince = false
      new MutationObserver(() => (window.changedSince = true)).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ['aria-expanded', 'aria-pressed', 'aria-selected', 'open', 'data-theme', 'aria-invalid'],
      })
    },
    [PRESSABLE, name],
  )
  const button = page.locator('[data-under-test]')
  // The skip link is only on screen while it has focus.
  const hidden = await button.evaluate((element) => element.matches('.sr-only'))
  // Brought into view first, so that only the press itself can move the page or the focus.
  await (hidden ? button.focus() : button.scrollIntoViewIfNeeded())
  await page.evaluate(() => {
    window.focusedBefore = document.activeElement
    window.scrolledBefore = window.scrollY
  })

  if (hidden) await button.press('Space')
  else await button.click()

  return expect
    .poll(
      () =>
        page
          .evaluate(() => {
            const focused = document.activeElement
            // A button that only takes the focus has done nothing.
            const movedOn =
              focused !== window.focusedBefore && focused !== document.body && !focused?.matches('[data-under-test]')
            return !window.sameDocument || window.changedSince || movedOn || window.scrollY !== window.scrolledBefore
          })
          // The page can be between two documents while it reloads.
          .catch(() => false),
      { timeout: 5000 },
    )
    .toBe(true)
    .then(
      () => true,
      () => false,
    )
}

/** A new tab on an empty app. */
async function emptyTab(context: BrowserContext) {
  for (const open of context.pages()) await open.close()
  const page = await otherTab(context)
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        localStorage.clear()
        sessionStorage.clear()
        indexedDB.deleteDatabase('futurelab').onsuccess = () => done()
      }),
  )
  return page
}

test('every button on every screen does something', async ({ context }) => {
  // It opens a screen afresh for each button.
  test.setTimeout(300_000)
  // Each name is pressed on the first screen that has it, and a reload or a retry again wherever it stands alone.
  const pressed = new Set<string>()
  const idle: string[] = []

  for (const screen of SCREENS) {
    let page = await emptyTab(context)
    await screen.open(page, context)
    const names = [...new Set(await pressable(page))].filter((name) => {
      const key = name === 'Reload' || name === 'Try again' ? `${screen.name}: ${name}` : name
      return !pressed.has(key) && !!pressed.add(key)
    })

    for (const [index, name] of names.entries()) {
      if (index > 0) {
        page = await emptyTab(context)
        await screen.open(page, context)
      }
      if (!(await hasEffect(page, name))) idle.push(`${screen.name}: ${name}`)
    }
  }

  expect(idle).toEqual([])
  expect(pressed.size).toBeGreaterThan(20)
})

for (const [title, answers] of [
  ['a plan that lasts', SAVINGS],
  ['a plan that runs short', ANSWERS],
] as const) {
  test(`says "Before tax" beside the verdict, the chart and the table of ${title}`, async ({ page }) => {
    await openPlan(page, answers)

    for (const [choice, verdict, rest] of [
      ["Today's dollars", "Today's dollars", "today's dollars"],
      ['Future dollars', 'Future dollars', 'future dollars'],
    ]) {
      await page.getByRole('button', { name: choice, exact: true }).click()
      await expect(page.getByText(`Before tax · ${verdict}`, { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: `Net worth, before tax, in ${rest}` })).toBeVisible()
      await expect(page.getByRole('heading', { name: `Year by year, before tax, in ${rest}` })).toBeVisible()
    }
    // On a narrow screen the short form of the verdict says it too.
    if (page.viewportSize()!.width < 1024) {
      await expect(page.getByRole('button', { name: /· Before tax$/ })).toBeVisible()
    }
  })
}

test('keeps plan values out of the address, the console and the browser key store', async ({ page, context }) => {
  // Made up, and unlike anything else the app holds.
  const values = ['Zanzibar', '1961', '987654', '987,654', '43210', '43,210', '31337', '31,337']
  const said: string[] = []
  context.on('console', (message) => said.push(message.text()))
  page.on('framenavigated', (frame) => said.push(frame.url()))
  context.on('request', (request) => {
    // The names of built files are made of letters and digits that could match by chance.
    if (!request.url().includes('/assets/')) said.push(request.url())
  })

  await openStarter(page)
  await answer(page, { ...ANSWERS, birthYear: '1961', cash: '987,654', spending: '43,210' })
  await submit(page)
  await showSide(page, 'Plan')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Zanzibar nest egg')
  await page.getByLabel('Balance', { exact: true }).fill('31337')

  // A save that fails must not put the entry anywhere either.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('No room', 'QuotaExceededError')
    }
  })
  await page.getByRole('button', { name: 'Save account' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Save account' }).click()
  await expect(page.getByRole('form')).toHaveCount(0)
  await showSide(page, 'Results')
  await page.getByRole('button', { name: 'Future dollars' }).click()
  await page.getByRole('button', { name: /^2027/ }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Year' })).toBeVisible()

  // The values are there to be leaked: they are in the database.
  const records = await storedRecords(page)
  for (const value of ['Zanzibar', '1961', '98765400', '4321000', '3133700']) expect(records).toContain(value)

  const kept = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
    cookies: document.cookie,
    address: location.href,
    state: history.state,
    title: document.title,
  }))
  expect(Object.keys(kept.local).sort()).toEqual(['futurelab.dollarMode', 'futurelab.theme'])
  const everywhere = [...said, JSON.stringify(kept), JSON.stringify(await context.cookies())].join('\n')
  expect(values.filter((value) => everywhere.includes(value))).toEqual([])
})
