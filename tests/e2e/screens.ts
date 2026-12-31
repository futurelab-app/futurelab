import { AxeBuilder } from '@axe-core/playwright'
import type { BrowserContext, Page } from '@playwright/test'
import { encodeBackup } from '../../src/domain/backup'
import type { Contribution, PlanDoc } from '../../src/domain/plan'
import type { PlanVersion } from '../../src/domain/planVersion'
import { CURRENT_DATABASE, holdDatabase, NEWER_DATABASE, writePlan, writeVersions } from './database'
import { fullFinances } from './finances'
import { expect } from './fixtures'
import { noShareSheet } from './sharing'
import { answer, ANSWERS, RESULT, savedPlan, submit, type Answers } from './starter'

/**
 * A page on the app's host that does not run the app, standing in for another tab. It asks for a built file, because
 * once the offline copy is in charge it answers every other address with the app.
 */
export async function otherTab(context: BrowserContext) {
  const page = await context.newPage()
  await page.goto('./theme.js')
  return page
}

/** Born January 1960, living on $600,000 of savings, which lasts. */
export const SAVINGS: Answers = { ...ANSWERS, cash: '100,000', investments: '500,000', spending: '24,000' }

const NOTHING: Answers = { ...ANSWERS, cash: '0', investments: '0', spending: '0' }

/** A trillion dollars growing for 79 years passes the largest number that can be exact. */
const HUGE: Answers = { ...ANSWERS, birthYear: '2011', investments: '1,000,000,000,000' }

export type Screen = {
  name: string
  /** Leaves the page showing the screen. */
  open(page: Page, context: BrowserContext): Promise<void>
}

export async function openStarter(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByLabel('Birth month')).toBeVisible()
}

export async function openPlan(page: Page, answers: Answers = SAVINGS) {
  await openStarter(page)
  await answer(page, answers)
  await submit(page)
  // Hidden on a narrow screen until its tab is chosen.
  await expect(page.getByRole('heading', { name: 'Assumptions', exact: true, includeHidden: true })).toBeAttached()
}

/** On a narrow screen one side is shown at a time. */
export async function showSide(page: Page, name: 'Plan' | 'Results') {
  if (page.viewportSize()!.width >= 1024) return
  const tab = page.getByRole('tab', { name, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openPlanSide(page: Page) {
  await openPlan(page)
  await showSide(page, 'Plan')
}

async function openSettings(page: Page) {
  await button(page, 'Settings').click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
}

/** Makes every attempt to open the database fail, as a private window can. */
async function refuseStorage(page: Page) {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('Refused.', 'SecurityError')
    }
  })
}

async function withStoredPlan(page: Page, context: BrowserContext, record: object, version: number) {
  const other = await otherTab(context)
  await writePlan(other, record, version)
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  return other
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
/** A dialog of the app. The notice that it works offline is a dialog too. */
const modal = (page: Page) => page.locator('[data-slot="dialog-content"]')
const question = (page: Page) => page.locator('[data-slot="alert-dialog-content"]')
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })

const monthly = (accountId: string, dollars: number): Contribution => ({
  id: `to-${accountId}`,
  accountId,
  from: 'leftover',
  incomeId: null,
  amount: { kind: 'amount', cents: dollars * 100, frequency: 'monthly', growth: { kind: 'none' } },
  match: null,
})

/** A share of pay into the 401(k), matched by half up to 6% of pay. */
const workSaving = (plan: PlanDoc, share: number): Contribution => ({
  id: 'work-saving',
  accountId: 'work',
  from: 'paycheck',
  incomeId: plan.incomes[0]!.id,
  amount: { kind: 'percent', share },
  match: { rate: 0.5, upToShare: 0.06 },
})

/**
 * Every kind of money, with savings, a match and a place for leftover cash. Born in January 1960 and working until 70,
 * so that the plan has few years and they are the years of the other screens.
 */
export function everyKind(): PlanDoc {
  const plan = fullFinances()
  return {
    ...plan,
    members: [{ ...plan.members[0]!, birthMonth: '1960-01', retirementAge: 70 }],
    contributions: [workSaving(plan, 0.1)],
    leftover: { to: 'account', accountId: plan.accounts[1]!.id },
  }
}

/** The same plan with two savings from what is left, so that there is an order to change. */
function twoInOrder(): PlanDoc {
  const plan = everyKind()
  const brokerage = plan.accounts[1]!
  return {
    ...plan,
    accounts: [...plan.accounts, { ...brokerage, id: 'ira', type: 'traditionalIra', name: 'IRA' }],
    contributions: [...plan.contributions, monthly(brokerage.id, 500), monthly('ira', 300)],
  }
}

/** Half of pay saved from the paycheck, which leaves too little for spending, and later money runs out as well. */
function overSaving(): PlanDoc {
  const plan = everyKind()
  return { ...plan, contributions: [workSaving(plan, 0.5)] }
}

/** Opens the app on a stored plan and its earlier versions, in the middle of `month`. */
async function openSaved(
  page: Page,
  context: BrowserContext,
  plan: PlanDoc = everyKind(),
  { versions = [], month = '2027-01' }: { versions?: PlanVersion[]; month?: string } = {},
) {
  const other = await otherTab(context)
  await writePlan(other, plan, CURRENT_DATABASE)
  await writeVersions(other, versions)
  await other.close()
  await page.clock.setFixedTime(new Date(`${month}-15T12:00:00`))
  await page.goto('./')
  await expect(button(page, 'Settings')).toBeVisible()
}

async function openSavedPlanSide(page: Page, context: BrowserContext, plan: PlanDoc = everyKind()) {
  await openSaved(page, context, plan)
  await showSide(page, 'Plan')
}

async function openNewAccount(page: Page, context: BrowserContext, type: string) {
  await openSavedPlanSide(page, context, { ...everyKind(), contributions: [] })
  await button(page, 'Add account').click()
  await field(page, 'Type').selectOption(type)
  await field(page, 'Balance').fill('10,000')
}

/** The open form of an account that saves from pay, with its type changed to `type`. */
async function changeTypeOfWorkPlan(page: Page, context: BrowserContext, type: string) {
  await openSavedPlanSide(page, context)
  await button(page, 'Edit Work plan').click()
  await field(page, 'Type').selectOption(type)
}

async function askToDelete(page: Page, context: BrowserContext, name: string, kind: string) {
  await openSavedPlanSide(page, context)
  await button(page, `Edit ${name}`).click()
  await button(page, `Delete ${kind}`).click()
  await expect(page.getByRole('alertdialog', { name: `Delete ${name}?` })).toBeVisible()
}

/** A plan from before the explanation of where data is kept, so that the explanation is shown over it. */
async function openExplanation(page: Page, context: BrowserContext) {
  const other = await otherTab(context)
  await writePlan(other, everyKind(), CURRENT_DATABASE, { explained: false })
  await other.close()
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await expect(page.getByRole('dialog', { name: 'Your data stays on this device', exact: true })).toBeVisible()
  await grown(page)
}

async function openStartOverQuestion(page: Page, context: BrowserContext) {
  await openExplanation(page, context)
  await button(page, 'Start over').click()
  await expect(page.getByRole('alertdialog', { name: 'Start over with real numbers?' })).toBeVisible()
}

const earlierVersions: PlanVersion[] = Array.from({ length: 10 }, (_, index) => {
  const plan = everyKind()
  const [cash, ...others] = plan.accounts
  return {
    savedAt: new Date(2026, 11, index + 1, 14, 5).toISOString(),
    reason: (['restore', 'restart', 'startOver', 'recovery'] as const)[index % 4]!,
    plan: { ...plan, accounts: [{ ...cash!, openingCents: index * 100_000 }, ...others] },
  }
})

const backupFile = () =>
  encodeBackup({
    kind: 'full',
    plans: [savedPlan()],
    versions: earlierVersions.slice(0, 2),
    settings: { theme: 'system', dollarMode: 'today' },
    exportedAt: '2027-01-10T12:00:00.000Z',
    appVersion: '0.2.3',
    engineVersion: 2,
  })

/** Gives a file to the picker that "Restore a backup file" opens. */
async function pickBackup(page: Page, content: string) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Restore a backup file').click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) })
}

/** A dialog grows into place, so measuring waits for the end of that. */
const grown = (page: Page) =>
  modal(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))

async function openPreviewFromSettings(page: Page, context: BrowserContext) {
  await openSaved(page, context)
  await button(page, 'Settings').click()
  await pickBackup(page, backupFile())
  await expect(page.getByRole('region', { name: 'In the backup', exact: true })).toBeVisible()
  await grown(page)
}

async function openUpdateBalances(page: Page, context: BrowserContext) {
  await openSaved(page, context, everyKind(), { month: '2028-01' })
  await showSide(page, 'Plan')
  await button(page, 'Update balances').click()
  await expect(modal(page)).toBeVisible()
}

async function openBreakdown(page: Page, context: BrowserContext, row: string) {
  await openSaved(page, context)
  if (row.includes(' ')) await page.getByRole('button', { name: /^2027 / }).click()
  await button(page, `Details for ${row}`).click()
  await expect(modal(page).getByRole('heading', { level: 2 })).toBeVisible()
  await grown(page)
}

export const SCREENS: Screen[] = [
  { name: 'the starter form, blank', open: openStarter },
  {
    name: 'the starter form with errors',
    async open(page) {
      await openStarter(page)
      await submit(page)
      await expect(page.getByText('Enter birth month.')).toBeVisible()
    },
  },
  {
    name: 'the results of a plan that lasts',
    async open(page) {
      await openPlan(page)
      await expect(page.getByText('Your money lasts until age 95.', { exact: true })).toBeVisible()
    },
  },
  {
    name: 'the results of a plan that runs short, with a year and the notes open',
    async open(page) {
      await openPlan(page, ANSWERS)
      await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: /^2027/ }).click()
      await button(page, 'How this is calculated').click()
      await expect(page.getByRole('heading', { name: 'What this leaves out' })).toBeVisible()
    },
  },
  {
    name: 'the plan side',
    open: openPlanSide,
  },
  {
    name: 'results with nothing to project yet',
    async open(page) {
      await openPlan(page, NOTHING)
      await expect(page.getByText('Nothing to project yet.', { exact: true })).toBeVisible()
      await expect(page.getByText('Nothing to chart yet', { exact: true })).toBeVisible()
    },
  },
  {
    name: 'results for numbers too large to calculate',
    async open(page) {
      await openPlan(page, HUGE)
      await expect(page.getByRole('alert')).toBeVisible()
    },
  },
  {
    name: 'empty income and expense lists, and no investment account',
    async open(page, context) {
      const record = savedPlan()
      const plan = { ...record, accounts: record.accounts.slice(0, 1), incomes: [], expenses: [] }
      await withStoredPlan(page, context, plan, CURRENT_DATABASE)
      await showSide(page, 'Plan')
      await expect(page.getByText('No income yet')).toBeVisible()
      await expect(page.getByText('No expenses yet')).toBeVisible()
    },
  },
  {
    name: 'an account form with errors',
    async open(page) {
      await openPlanSide(page)
      await button(page, 'Add account').click()
      await button(page, 'Save account').click()
      await expect(page.getByText('Enter name.')).toBeVisible()
    },
  },
  {
    name: 'an income form with errors, its dates open',
    async open(page) {
      await openPlanSide(page)
      await button(page, 'Add income').click()
      await button(page, 'Now until retirement').click()
      const end = page.getByRole('group', { name: 'End', exact: true })
      await end.getByRole('radio', { name: 'On a date' }).click()
      await button(page, 'Save income').click()
      await expect(page.getByText('Enter name.')).toBeVisible()
      await expect(end.getByText('Enter year.')).toBeVisible()
    },
  },
  {
    name: 'an expense form with errors',
    async open(page) {
      await openPlanSide(page)
      await region(page, 'Expenses').getByRole('button', { name: 'Add expense' }).click()
      await button(page, 'Save expense').click()
      await expect(page.getByText('Enter name.')).toBeVisible()
    },
  },
  {
    name: 'values saved as you go, with errors',
    async open(page) {
      await openPlanSide(page)
      for (const [label, text] of [
        ['Retirement age', '9'],
        ['Investment return per year', '999'],
      ]) {
        await page.getByLabel(label!, { exact: true }).fill(text!)
        await page.getByLabel(label!, { exact: true }).blur()
      }
      await expect(page.getByText(/^The projection still uses/)).toHaveCount(2)
    },
  },
  {
    name: 'Settings',
    async open(page) {
      await openPlan(page)
      await openSettings(page)
    },
  },
  {
    name: 'Settings with a backup file made',
    async open(page) {
      await noShareSheet(page)
      await openPlan(page)
      await openSettings(page)
      await button(page, 'Save a full backup').click()
      await expect(page.getByText(/^Backup file made: /)).toBeVisible()
    },
  },
  {
    name: 'the question before deleting everything',
    async open(page) {
      await openPlan(page)
      await openSettings(page)
      await button(page, 'Delete all FutureLab data').click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
    },
  },
  {
    name: 'the question before deleting an account',
    async open(page) {
      await openPlanSide(page)
      await button(page, 'Edit Investments').click()
      await button(page, 'Delete account').click()
      await expect(page.getByRole('alertdialog', { name: 'Delete Investments?' })).toBeVisible()
    },
  },
  {
    name: 'the question before dropping typed changes',
    async open(page) {
      await openPlanSide(page)
      await button(page, 'Add account').click()
      await page.getByLabel('Name', { exact: true }).fill('Rainy day')
      await button(page, 'Cancel').click()
      await expect(page.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeVisible()
    },
  },
  {
    name: 'storage that cannot be opened',
    async open(page) {
      await refuseStorage(page)
      await page.goto('./')
      await expect(heading(page, "FutureLab can't open storage")).toBeVisible()
      await page.getByText('Details', { exact: true }).click()
    },
  },
  {
    name: 'a saved plan that cannot be opened',
    async open(page, context) {
      await withStoredPlan(
        page,
        context,
        { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' },
        CURRENT_DATABASE,
      )
      await expect(heading(page, "Your saved plan couldn't be opened")).toBeVisible()
    },
  },
  {
    name: 'waiting for an older tab to close',
    async open(page, context) {
      await holdDatabase(await otherTab(context), 5)
      await page.goto('./')
      await expect(heading(page, 'Close other FutureLab tabs')).toBeVisible()
    },
  },
  {
    name: 'an app that was updated in another tab',
    async open(page, context) {
      await openStarter(page)
      await holdDatabase(await otherTab(context), NEWER_DATABASE)
      await expect(heading(page, 'FutureLab was updated in another tab')).toBeVisible()
    },
  },
  {
    name: 'a plan kept on screen after an update in another tab',
    async open(page, context) {
      const other = await withStoredPlan(page, context, savedPlan(), CURRENT_DATABASE)
      await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
      await holdDatabase(other, NEWER_DATABASE)
      await expect(page.getByRole('alert').getByText('FutureLab was updated in another tab')).toBeVisible()
    },
  },
  {
    name: 'data that was deleted in another tab',
    async open(page, context) {
      await openStarter(page)
      const other = await otherTab(context)
      await other.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const request = indexedDB.deleteDatabase('futurelab')
            request.onsuccess = () => resolve()
            request.onerror = () => reject(request.error)
          }),
      )
      await expect(heading(page, 'Your data was deleted in another tab')).toBeVisible()
    },
  },
  {
    name: 'a plan from a newer version',
    async open(page, context) {
      await withStoredPlan(page, context, savedPlan(), NEWER_DATABASE)
      await expect(page.getByRole('alert').getByText('This plan was saved by a newer version')).toBeVisible()
      await showSide(page, 'Plan')
    },
  },
  {
    name: 'results with every kind of money, and the line about leftover cash',
    async open(page, context) {
      await openSaved(page, context)
      await expect(page.getByRole('listitem').filter({ hasText: /^Debts$/ })).toBeVisible()
      await expect(page.locator('#left-over-line')).toContainText('goes into Brokerage. Before tax.')
    },
  },
  {
    name: 'the question about leftover cash, sent without an answer',
    async open(page, context) {
      await openSaved(page, context, { ...everyKind(), leftover: null })
      await button(page, 'Save choice').click()
      await expect(sentence(page, 'Choose where leftover cash goes.')).toBeVisible()
    },
  },
  {
    name: 'the question about leftover cash, with no account chosen',
    async open(page, context) {
      await openSaved(page, context, { ...everyKind(), leftover: null })
      await radio(page, 'Put it in an account').click()
      await button(page, 'Save choice').click()
      await expect(sentence(page, 'Choose an account.')).toBeVisible()
    },
  },
  {
    name: 'the warning that savings from pay leave too little, beside a shortfall',
    async open(page, context) {
      await openSaved(page, context, overSaving())
      await expect(page.getByText(/^After your paycheck savings, pay does not cover spending/)).toBeVisible()
      await expect(page.getByText(/^Money runs short in /).last()).toBeAttached()
    },
  },
  { name: 'the breakdown of a year', open: (page, context) => openBreakdown(page, context, '2027') },
  { name: 'the breakdown of a month', open: (page, context) => openBreakdown(page, context, 'Mar 2027') },
  {
    name: 'the plan side with every kind of money and a savings order',
    async open(page, context) {
      await openSavedPlanSide(page, context, twoInOrder())
      await expect(button(page, 'Move IRA up')).toBeVisible()
    },
  },
  {
    name: 'an account form with every question open',
    async open(page, context) {
      await openNewAccount(page, context, '401k')
      await radio(page, 'A percent of salary').click()
      await field(page, 'Percent of Salary').fill('10')
      await field(page, 'Employer match').fill('50')
      await field(page, 'Up to this percent of salary (optional)').fill('6')
      await button(page, 'Return and fees').click()
      await expect(field(page, 'Yearly fee')).toBeVisible()
      await expect(page.getByText(/^About \$750 a month from you/)).toBeVisible()
    },
  },
  {
    name: 'an account form with a set amount that grows at its own rate',
    async open(page, context) {
      await openNewAccount(page, context, 'brokerage')
      await radio(page, 'A set amount').click()
      await field(page, 'Amount').fill('500')
      await radio(page, 'Custom rate').click()
      await field(page, 'Growth rate per year').fill('2')
      await expect(field(page, 'Stops when this income ends')).toBeVisible()
    },
  },
  {
    name: 'an account form without a salary',
    async open(page) {
      await openPlanSide(page)
      await button(page, 'Add account').click()
      await field(page, 'Type').selectOption('401k')
      await expect(sentence(page, 'Add a salary under Income first.')).toBeVisible()
    },
  },
  {
    name: 'an account form whose new type takes no savings from pay',
    async open(page, context) {
      await changeTypeOfWorkPlan(page, context, 'checking')
      await expect(page.getByText(/^Savings from pay and the employer match do not apply/)).toBeVisible()
    },
  },
  {
    name: 'an account form whose new type takes no match',
    async open(page, context) {
      await changeTypeOfWorkPlan(page, context, 'traditionalIra')
      await expect(page.getByText(/^The employer match does not apply/)).toBeVisible()
    },
  },
  {
    name: 'the question before deleting an income with savings',
    async open(page, context) {
      await askToDelete(page, context, 'Salary', 'income')
      await expect(question(page)).toContainText('Work plan')
    },
  },
  {
    name: 'the question before deleting the account that gets leftover cash',
    async open(page, context) {
      await askToDelete(page, context, 'Brokerage', 'account')
      await expect(question(page)).toContainText('Leftover cash goes here now.')
    },
  },
  {
    name: 'the property list, and a new property with errors',
    async open(page, context) {
      await openSavedPlanSide(page, context)
      await button(page, 'Add property').click()
      await radio(page, 'Custom rate').click()
      await button(page, 'Save property').click()
      await expect(sentence(page, 'Choose a type.')).toBeVisible()
    },
  },
  {
    name: 'the loan list, and a new loan asking about spending',
    async open(page, context) {
      await openSavedPlanSide(page, context)
      await button(page, 'Add loan').click()
      await field(page, 'Type').selectOption('auto')
      await field(page, 'Amount still owed').fill('20,000')
      await field(page, 'Interest rate per year').fill('6')
      await field(page, 'Monthly payment').fill('400')
      await radio(page, 'Yes').click()
      await button(page, 'Save loan').click()
      await expect(sentence(page, 'Choose whether to lower it.')).toBeVisible()
    },
  },
  {
    name: 'Settings with ten earlier versions and a backup file made',
    async open(page, context) {
      await noShareSheet(page)
      await openSaved(page, context, everyKind(), { versions: earlierVersions })
      await openSettings(page)
      await expect(button(page, 'View version from December 10, 2026, 2:05 PM')).toBeVisible()
      await button(page, 'Save a full backup').click()
      await expect(page.getByText(/^Backup file made: /)).toBeVisible()
    },
  },
  {
    name: 'a backup file that is refused',
    async open(page) {
      await openStarter(page)
      await pickBackup(page, 'month,balance\n2027-01,24000\n')
      await expect(sentence(page, 'This is not a FutureLab backup')).toBeVisible()
      await grown(page)
    },
  },
  {
    name: 'the preview of a restore on an empty device',
    async open(page) {
      await openStarter(page)
      await pickBackup(page, backupFile())
      await expect(button(page, 'Restore this backup')).toBeVisible()
      await grown(page)
    },
  },
  { name: 'the preview of a restore beside the plan here', open: openPreviewFromSettings },
  {
    name: 'the preview of an earlier version to recover',
    async open(page, context) {
      await openSaved(page, context, everyKind(), { versions: earlierVersions.slice(0, 1) })
      await openSettings(page)
      await button(page, 'View version from December 1, 2026, 2:05 PM').click()
      await expect(page.getByRole('region', { name: 'Earlier version', exact: true })).toBeVisible()
      await grown(page)
    },
  },
  {
    name: 'the notice about a restored backup, with Undo',
    async open(page, context) {
      await openPreviewFromSettings(page, context)
      await button(page, 'Replace with the backup').click()
      await expect(button(page, 'Undo restore')).toBeVisible()
      await expect(modal(page)).toHaveCount(0)
    },
  },
  {
    name: 'updating balances, with values missing',
    async open(page, context) {
      await openUpdateBalances(page, context)
      await button(page, 'Review changes').click()
      await expect(page.getByText(/values are missing\.$/)).toBeVisible()
      await grown(page)
    },
  },
  {
    name: 'updating balances, the review',
    async open(page, context) {
      await openUpdateBalances(page, context)
      for (const same of await modal(page).getByRole('button', { name: 'Same as before' }).all()) await same.click()
      await button(page, 'Review changes').click()
      await expect(modal(page).getByRole('heading', { name: 'Check the new amounts' })).toBeFocused()
      await grown(page)
    },
  },
  {
    name: 'the reminder to save a backup',
    async open(page, context) {
      // The plan was first seen 45 days before.
      const other = await otherTab(context)
      await other.evaluate(() => localStorage.setItem('futurelab.backupClock', '2026-12-01'))
      await other.close()
      await openSaved(page, context)
      await expect(sentence(page, 'Your plan has not been backed up yet.')).toBeVisible()
    },
  },
  { name: 'the explanation of where data is kept', open: openExplanation },
  { name: 'the question before starting over', open: openStartOverQuestion },
  {
    name: 'the first questions again, over a plan',
    async open(page, context) {
      await openStartOverQuestion(page, context)
      await page.getByRole('alertdialog').getByRole('button', { name: 'Start over', exact: true }).click()
      await expect(sentence(page, 'Your current plan stays until you finish.')).toBeVisible()
      await expect(question(page)).toHaveCount(0)
      await expect(modal(page)).toHaveCount(0)
    },
  },
]

/**
 * What runs past a side of the window, or is clipped by a box around it. The table region scrolls on its own, and so may
 * a box holding a word too wide for it, such as a large amount, which is never broken.
 */
export const cutOff = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = []
    const past = document.documentElement.scrollWidth - window.innerWidth
    if (past > 0) found.push(`the page scrolls sideways by ${past}px`)

    const widestWord = (box: Element) => {
      const range = document.createRange()
      let widest = 0
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of node.textContent!.matchAll(/\S+/g)) {
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          widest = Math.max(widest, range.getBoundingClientRect().width)
        }
      }
      return widest
    }
    const scrollsForAWord = (element: Element) => {
      for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
        const { overflowX } = getComputedStyle(box)
        if ((overflowX === 'auto' || overflowX === 'scroll') && widestWord(box) > box.clientWidth) return true
      }
      return false
    }

    for (const element of document.querySelectorAll('body *')) {
      // Behind a dialog, meant for screen readers only, or in a box that scrolls its own content.
      if (element.closest('[inert], [aria-hidden="true"], .sr-only, [role="region"][tabindex="0"], select, textarea')) {
        continue
      }
      if (!element.checkVisibility({ visibilityProperty: true })) continue
      const texts = [...element.childNodes].filter((node) => node.nodeType === 3 && node.textContent!.trim())
      if (!texts.length || scrollsForAWord(element)) continue
      const said = texts
        .map((node) => node.textContent!.trim())
        .join(' ')
        .slice(0, 50)

      for (const text of texts) {
        const range = document.createRange()
        range.selectNodeContents(text)
        if ([...range.getClientRects()].some((rect) => rect.left < -1 || rect.right > window.innerWidth + 1)) {
          found.push(`past the window: ${said}`)
        }
      }
      for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(box)
        const name = box.getAttribute('data-slot') ?? box.tagName
        if (overflowX !== 'visible' && box.scrollWidth > box.clientWidth + 1) {
          found.push(`clipped sideways by the ${name}, ${box.scrollWidth - box.clientWidth}px: ${said}`)
        }
        if ((overflowY === 'hidden' || overflowY === 'clip') && box.scrollHeight > box.clientHeight + 1) {
          found.push(`clipped below by the ${name}: ${said}`)
        }
      }
    }
    return [...new Set(found)]
  })

/** The automated accessibility rules, and nothing cut off. A screen passes with no finding from either. */
export async function checkScreen(page: Page) {
  // A message caught halfway through its fade has too little contrast.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => document.fonts.ready)
  // A control scrolled partly under the bar that stays in view would be called too small to press, so the bar is left
  // at its own place for the length of the scan.
  const stays = page.locator('aside')
  await stays.evaluateAll((bars) => bars.forEach((bar) => ((bar as HTMLElement).style.position = 'static')))
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze()
  await stays.evaluateAll((bars) => bars.forEach((bar) => ((bar as HTMLElement).style.position = '')))
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual(
    [],
  )
  expect(await cutOff(page)).toEqual([])
}
