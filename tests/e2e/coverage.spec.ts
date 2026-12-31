import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CURRENT_DATABASE, storedRecords, writePlan } from './database'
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
    valuesBefore?: string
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
const RESTART_FULL = e2e('restart', 'leaves the plan and its versions as they were when storage is full')
const RESTORE_FULL = e2e('restore', 'changes nothing when storage is full, and restores on a second try')
const RECOVER_FULL = e2e('versions', 'changes nothing when storage is full')
const LOAN_FAILS = e2e('loans', 'writes neither the loan nor the expense when the write fails')
const RESTORE_BUSY = e2e('restore', 'says that it is checking and then restoring, and cannot be left while restoring')
const RESTORE_WIDTHS = e2e('restore', 'passes the screen check with ')
const EVERY_BLOCK = e2e('breakdown', 'adds up every block of a month and of a year, in ')
const BACKUP_BUSY = e2e('reminder', 'is busy while the file is made, then names the file')
const BACKUP_UNMADE = e2e('reminder', 'says that the data is unchanged when the file could not be handed over')
const NO_ORDER = e2e('savings-order', 'has no move buttons for one saving, and no section without savings or a choice')
const FULL_LIST = unit('ItemForm.test.tsx', 'gives the limit of the ')
const CARD_NOT_SAVED = e2e('leftover', 'keeps what was picked when it cannot be saved, and says so')
const NOT_REPLACED = e2e('start-over', 'says that nothing was replaced when the write fails, and works on a second try')

/** Every screen and part of the app, with each state the interface rules list for it. */
const STATES: Record<string, Record<string, Test[]>> = {
  'verdict and tabs that stay in view': {
    overflow: [e2e('layout', 'keeps the compact verdict and the tabs in view while the page scrolls'), FITS],
    'long text': [FITS],
  },
  'header and Settings button': {
    loading: [e2e('settings', 'opens while storage is still opening, with placeholders for the storage rows')],
    error: [e2e('settings', 'offers only theme and version when storage cannot be opened')],
    overflow: [e2e('shell', 'fits a 320px screen without scrolling sideways'), FITS],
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
  'backup section': {
    empty: [e2e('backup', 'has nothing to save before there is a plan')],
    loading: [e2e('backup', 'hands the file over within the press, and notes the backup once it is shared')],
    error: [e2e('backup', 'says that the data is unchanged when the file could not be handed over')],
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
  'property, loan and version lists': {
    empty: [
      e2e('property', 'passes the accessibility and layout checks, empty, filled in and with a long name'),
      e2e('loans', 'adds a loan, shows when it is paid off, and lowers the spending that included it'),
      e2e('versions', 'says that there are no earlier versions yet'),
    ],
    loading: [LIST_SKELETON, e2e('versions', 'shows two placeholders while storage is still opening')],
  },
  'every write of the new parts': {
    loading: [
      BACKUP_BUSY,
      RESTORE_BUSY,
      e2e('restart', 'restarts once for two presses, and cannot be left while restarting'),
      here(SAVING),
    ],
    error: [
      e2e('property', 'keeps every typed value when the write fails'),
      LOAN_FAILS,
      e2e('savings-order', 'says that a move was not saved, and keeps the order'),
      CARD_NOT_SAVED,
      RESTORE_FULL,
      RECOVER_FULL,
      RESTART_FULL,
    ],
  },
  'restore, recovery, restart and loan with expense': {
    error: [RESTORE_FULL, RECOVER_FULL, RESTART_FULL, LOAN_FAILS],
  },
  'chart, table and breakdown with every kind of money': {
    populated: [
      e2e('chart', 'names and draws six kinds of money, in the '),
      e2e('results', 'adds up every column of a plan with every kind of money, and scrolls them at 320px'),
      EVERY_BLOCK,
    ],
  },
  'loan with a change to an expense': { partial: [LOAN_FAILS] },
  'saving without a salary': {
    partial: [unit('contributionView.test.ts', 'says on its row that it is not counted, and nothing about a match')],
  },
  'table with every column': {
    overflow: [e2e('results', 'adds up every column of a plan with every kind of money, and scrolls them at 320px')],
  },
  'preview, breakdown and settings on a phone': {
    overflow: [RESTORE_WIDTHS, e2e('breakdown', 'passes the screen checks open, '), FITS],
  },
  'savings order': {
    empty: [NO_ORDER],
    'zero, one or many': [NO_ORDER],
    error: [
      e2e('savings-order', 'says that a move was not saved, and keeps the order'),
      e2e('savings-order', 'sets the amount to keep in cash, refuses a wrong one, and goes back to the default'),
    ],
    partial: [unit('contributionView.test.ts', 'explains an amount above the balance, and one that changes nothing')],
  },
  'update balances': {
    empty: [e2e('restart', 'asks only about what the plan has')],
    partial: [e2e('restart', 'refuses blank values and a payment that is too small')],
    error: [
      e2e('restart', 'keeps the entries when the plan changed in another tab, and takes the latest'),
      RESTART_FULL,
    ],
    'long text': [e2e('restart', 'fits a narrow screen on both steps'), FITS],
  },
  'restore file': {
    error: [
      e2e('restore', 'refuses '),
      e2e('restore', 'reads a file of exactly the limit, and refuses one byte more without reading it'),
      e2e('restore', 'says that a file could not be read, and changes nothing'),
    ],
  },
  'version list': {
    'zero, one or many': [
      e2e('versions', 'says that there are no earlier versions yet'),
      e2e('versions', 'recovers the oldest of ten, keeps ten with the replaced plan first, and can undo'),
    ],
    error: [
      e2e('versions', 'says that the list could not be read'),
      e2e('versions', 'says that a version of a newer format cannot be opened, and gives it no button'),
    ],
  },
  'chart series': {
    'zero, one or many': [e2e('chart', 'lists only what the plan has: cash and net worth for cash alone')],
  },
  'long names, type labels and the verdict in the preview': {
    'long text': [
      e2e('account-types', 'wraps a long name at 320px and keeps its amount on one line'),
      e2e('savings', 'wraps long names in the questions, the rows and the delete question at 320px'),
      RESTORE_WIDTHS,
    ],
  },
  'type picker': {
    empty: [e2e('account-types', 'adds a 401(k) by name, which is saved and projected')],
    error: [e2e('account-types', 'keeps the only cash account a cash account, and says why')],
    'long text': [e2e('account-types', 'wraps a long name at 320px and keeps its amount on one line'), FITS],
  },
  'leftover question': {
    empty: [
      unit('leftOverView.test.ts', 'asks nothing when nothing is left to place'),
      unit('leftOverView.test.ts', 'says that nothing is left over when '),
    ],
    loading: [here(PLACEHOLDERS)],
    error: [CARD_NOT_SAVED, e2e('leftover', 'says what is missing from a choice, by keyboard')],
  },
  'paycheck savings warning': {
    populated: [
      e2e('leftover', 'warns that savings pay for what is saved from the paycheck'),
      unit('leftOverView.test.ts', 'is not given when nothing is saved from the paycheck'),
    ],
    'long text': [e2e('leftover', 'warns beside a shortfall, on a screen 320px wide')],
  },
  'property list and form': {
    empty: [e2e('property', 'adds a car, which the row, the table and the chart show')],
    partial: [e2e('property', 'saves nothing until a change rule is chosen, and keeps the rate in range')],
  },
  'property and loan lists': { 'zero, one or many': [FULL_LIST] },
  'loan list and form': {
    empty: [e2e('loans', 'adds a loan, shows when it is paid off, and lowers the spending that included it')],
    error: [e2e('loans', 'refuses a payment that does not cover the interest'), LOAN_FAILS],
    partial: [e2e('loans', 'adds a loan, shows when it is paid off, and lowers the spending that included it')],
  },
  'restore preview': {
    empty: [
      e2e('restore', 'restores a saved backup after everything was deleted, from the starter form'),
      e2e('restore', 'refuses '),
    ],
    loading: [RESTORE_BUSY],
    overflow: [RESTORE_WIDTHS],
  },
  'what you add and the employer match': {
    empty: [e2e('savings', 'enters 10% of salary into a 401(k) with an employer who matches half')],
    error: [
      e2e('savings', 'accepts 0 to 100 percent saved, and a match of 0 to 200 percent'),
      e2e('savings', 'says why pay choices are off without a salary'),
    ],
    partial: [e2e('savings', 'counts one match over a 401(k) and a Roth 401(k), and says so on both')],
  },
  'month and year breakdown': {
    populated: [EVERY_BLOCK],
    error: [e2e('breakdown', 'closes when a change in another tab leaves no projection')],
    'zero, one or many': [
      e2e('breakdown', 'stops at the first and the last month and year of the plan'),
      unit('breakdownView.test.ts', 'says only that it is paid off in the months after the last payment'),
    ],
  },
  'backup buttons and reminder': {
    loading: [
      BACKUP_BUSY,
      e2e('backup', 'hands the file over within the press, and notes the backup once it is shared'),
    ],
    error: [BACKUP_UNMADE, e2e('reminder', 'notes nothing when the sheet is closed')],
  },
  'data explanation': {
    error: [NOT_REPLACED, unit('startOver.test.ts', 'counts as given while storage cannot be read')],
    'long text': [e2e('start-over', 'keeps the choices within reach at 320px with large text'), FITS],
  },
  'question before starting over': {
    'long text': [FITS],
  },
  'first questions over a plan': {
    empty: [e2e('start-over', 'opens the first questions on starting over, and writes nothing')],
    error: [
      NOT_REPLACED,
      e2e('start-over', 'keeps the typed answers when another tab saved, and keeps that latest version'),
      e2e('start-over', 'holds the replacement back while another tab has unsaved changes'),
    ],
    'long text': [FITS],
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

  expect(states).toHaveLength(155)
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
  await writePlan(other, savedPlan(), CURRENT_DATABASE)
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
  // The line that will ask about leftover money, under the verdict's placeholders.
  await expect(page.locator('[aria-busy="true"] + [data-slot="skeleton"]')).toHaveCount(1)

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
    payMonth: null,
  }
  const thirty = <T extends { id: string; name: string }>(item: T) =>
    Array.from({ length: 30 }, (_, index) => ({
      ...item,
      id: `${item.id}-${index}`,
      name: `${item.name} ${index + 1}`,
    }))
  const other = await otherTab(context)
  await writePlan(other, { ...record, incomes: thirty(pay), expenses: thirty(record.expenses[0]!) }, CURRENT_DATABASE)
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
  await page.getByLabel('Type', { exact: true }).selectOption('brokerage')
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
  test(`${screen.name} marks its errors and names nothing unfinished`, async ({ page, context }) => {
    await screen.open(page, context)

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
/** What is hidden, or behind an open dialog. The dialog leaves areas that announce changes unhidden, so its own mark counts. */
const OUT_OF_REACH = '[inert], [aria-hidden="true"], [data-base-ui-inert]'

/** Waits until the page has stopped changing by itself, so that a late chart or message is not taken for an answer, or missed. */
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

/** The buttons a person can press now, by name, leaving out the choice of a set that is already made. */
async function pressable(page: Page): Promise<string[]> {
  await settled(page)
  return page.evaluate(
    ([selector, outOfReach]) => {
      const usable = [...document.querySelectorAll(selector!)].filter(
        (button) =>
          // Base UI's focus guards are buttons only to VoiceOver, and move focus on as soon as they get it.
          !button.matches('[data-base-ui-focus-guard]') &&
          !button.closest(outOfReach!) &&
          !button.matches(':disabled, [aria-disabled="true"], [aria-pressed="true"], [aria-selected="true"]') &&
          button.checkVisibility(),
      )
      return usable.map((button) => (button.getAttribute('aria-label') ?? button.textContent!).trim())
    },
    [PRESSABLE, OUT_OF_REACH],
  )
}

/** Presses the button of that name, and says whether anything came of it. */
async function hasEffect(page: Page, name: string): Promise<boolean> {
  // With nothing focused, any move of the focus is the button's doing.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await settled(page)
  await page.evaluate(
    ([selector, outOfReach, wanted]) => {
      const button = [...document.querySelectorAll<HTMLElement>(selector!)].find(
        (each) =>
          !each.closest(outOfReach!) && (each.getAttribute('aria-label') ?? each.textContent!).trim() === wanted,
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
    [PRESSABLE, OUT_OF_REACH, name],
  )
  const button = page.locator('[data-under-test]')
  // The skip link is only on screen while it has focus.
  const hidden = await button.evaluate((element) => element.matches('.sr-only'))
  // Brought into view first, so that only the press itself can move the page or the focus.
  await (hidden ? button.focus() : button.scrollIntoViewIfNeeded())
  await page.evaluate(() => {
    window.focusedBefore = document.activeElement
    window.scrolledBefore = window.scrollY
    window.valuesBefore = [...document.querySelectorAll('input')].map((input) => input.value).join('\n')
  })

  // A file picker leaves no trace in the page, and is an effect all the same.
  let pickedFile = false
  const picker = () => (pickedFile = true)
  page.on('filechooser', picker)
  if (hidden) await button.press('Space')
  else await button.click({ timeout: 30_000 })

  return expect
    .poll(
      () =>
        page
          .evaluate(() => {
            const focused = document.activeElement
            // A button that only takes the focus has done nothing.
            const movedOn =
              focused !== window.focusedBefore && focused !== document.body && !focused?.matches('[data-under-test]')
            const filled =
              [...document.querySelectorAll('input')].map((input) => input.value).join('\n') !== window.valuesBefore
            return (
              !window.sameDocument ||
              window.changedSince ||
              movedOn ||
              filled ||
              window.scrollY !== window.scrolledBefore
            )
          })
          // The page can be between two documents while it reloads.
          .catch(() => false)
          .then((changed) => changed || pickedFile),
      { timeout: 5000 },
    )
    .toBe(true)
    .then(
      () => true,
      () => false,
    )
    .finally(() => page.off('filechooser', picker))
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

/** Holds the buttons that most screens share. Its own part presses them, and the other parts leave them out. */
const SHARED = SCREENS.find(({ name }) => name === 'the results of a plan that lasts')!

/** Parts for the other screens. Opening a screen takes most of the time, so each part opens only its own. */
const PARTS = 4

for (let part = 0; part <= PARTS; part++) {
  const own =
    part === 0 ? [SHARED] : SCREENS.filter((screen) => screen !== SHARED).filter((_, i) => i % PARTS === part - 1)

  test(`every button on every screen does something, ${part === 0 ? 'the shared ones' : `part ${part} of ${PARTS}`}`, async ({
    context,
  }) => {
    // It opens a screen afresh for each button.
    test.setTimeout(900_000)
    // Each name is pressed on the first screen that has it, and a reload or a retry again wherever it stands alone.
    const keyOn = (screen: (typeof SCREENS)[number], name: string) =>
      name === 'Reload' || name === 'Try again' ? `${screen.name}: ${name}` : name
    const seen = new Set<string>()
    const idle: string[] = []

    if (part > 0) {
      const page = await emptyTab(context)
      await SHARED.open(page, context)
      for (const name of await pressable(page)) seen.add(keyOn(SHARED, name))
    }

    for (const screen of own) {
      let page = await emptyTab(context)
      await screen.open(page, context)
      let untouched = true

      for (const name of new Set(await pressable(page))) {
        const key = keyOn(screen, name)
        if (seen.has(key)) continue
        seen.add(key)

        if (!untouched) {
          page = await emptyTab(context)
          await screen.open(page, context)
        }
        untouched = false
        if (!(await hasEffect(page, name))) idle.push(`${screen.name}: ${name}`)
      }
    }

    expect(idle).toEqual([])
    expect(seen.size).toBeGreaterThan(20)
  })
}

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

/** The screen of that name in the shared list. */
const screenNamed = (wanted: string) => SCREENS.find(({ name }) => name === wanted)!

const PREVIEW_SAYS = 'Results are before tax. Taxes will make them look worse.'
const BREAKDOWN_SAYS = [/· Before tax · Today's dollars$/, 'Taxes are not modeled yet. They will make this look worse.']

for (const [block, screen, said] of [
  [
    'the line about leftover cash',
    'results with every kind of money, and the line about leftover cash',
    [/ goes into Brokerage\. Before tax\.$/],
  ],
  [
    'the question about leftover cash',
    'the question about leftover cash, sent without an answer',
    [/ is left over in 2027\. .*Before tax\.$/],
  ],
  [
    'the paycheck savings warning',
    'the warning that savings from pay leave too little, beside a shortfall',
    [/^After your paycheck savings, .*Before tax\.$/],
  ],
  ['the breakdown of a year', 'the breakdown of a year', BREAKDOWN_SAYS],
  ['the breakdown of a month', 'the breakdown of a month', BREAKDOWN_SAYS],
  ['the preview of a restore', 'the preview of a restore beside the plan here', [PREVIEW_SAYS]],
  ['the preview of a restore on an empty device', 'the preview of a restore on an empty device', [PREVIEW_SAYS]],
  ['the preview of a recovery', 'the preview of an earlier version to recover', [PREVIEW_SAYS]],
  ['each earlier version', 'Settings with ten earlier versions and a backup file made', [/^Net worth .*, before tax$/]],
] as const) {
  test(`says "Before tax" on ${block}`, async ({ page, context }) => {
    await screenNamed(screen).open(page, context)

    for (const text of said) await expect(page.getByText(text).first()).toBeVisible()
    if (block === 'each earlier version') await expect(page.getByText(said[0]!)).toHaveCount(10)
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
  await page.getByLabel('Type', { exact: true }).selectOption('brokerage')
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
  expect(Object.keys(kept.local).sort()).toEqual([
    'futurelab.backupClock',
    'futurelab.dataExplained',
    'futurelab.dollarMode',
    'futurelab.theme',
  ])
  const everywhere = [...said, JSON.stringify(kept), JSON.stringify(await context.cookies())].join('\n')
  expect(values.filter((value) => everywhere.includes(value))).toEqual([])
})
