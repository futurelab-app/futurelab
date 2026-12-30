import type { BrowserContext, Page } from '@playwright/test'
import { writePlan } from './database'
import { expect } from './fixtures'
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

/** Holds a connection to the database from another tab, which stands in the way of a later version. */
function hold(other: Page, version: number) {
  return other.evaluate(
    (wanted) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab', wanted)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      }),
    version,
  )
}

async function withStoredPlan(page: Page, context: BrowserContext, record: object, version: number) {
  const other = await otherTab(context)
  await writePlan(other, record, version)
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  return other
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })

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
      await withStoredPlan(page, context, plan, 10)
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
      await withStoredPlan(page, context, { id: 'plan-1', schemaVersion: 1, revision: 1, accounts: 'damaged' }, 10)
      await expect(heading(page, "Your saved plan couldn't be opened")).toBeVisible()
    },
  },
  {
    name: 'waiting for an older tab to close',
    async open(page, context) {
      await hold(await otherTab(context), 5)
      await page.goto('./')
      await expect(heading(page, 'Close other FutureLab tabs')).toBeVisible()
    },
  },
  {
    name: 'an app that was updated in another tab',
    async open(page, context) {
      await openStarter(page)
      await hold(await otherTab(context), 20)
      await expect(heading(page, 'FutureLab was updated in another tab')).toBeVisible()
    },
  },
  {
    name: 'a plan kept on screen after an update in another tab',
    async open(page, context) {
      const other = await withStoredPlan(page, context, savedPlan(), 10)
      await expect(page.getByText(RESULT, { exact: true })).toBeVisible()
      await hold(other, 20)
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
      await withStoredPlan(page, context, savedPlan(), 20)
      await expect(page.getByRole('alert').getByText('This plan was saved by a newer version')).toBeVisible()
      await showSide(page, 'Plan')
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
