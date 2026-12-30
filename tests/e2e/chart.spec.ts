import type { BrowserContext, Page } from '@playwright/test'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen } from './screens'
import { answer, ANSWERS, createPlan, RESULT, submit, type Answers } from './starter'
import { startStaticServer, type StaticServer } from './staticServer'

// Born January 1992, saving until retiring at 60, and short of money from March 2074.
const SAVER: Answers = {
  birthMonth: 'January',
  birthYear: '1992',
  retirementAge: '60',
  cash: '20,000',
  investments: '100,000',
  income: '60,000',
  spending: '36,000',
}

// The colors of the style tokens, as the canvas holds them.
const LIGHT = { investment: '#b2abbf', cash: '#e4e1ea', edge: '#5b5170', warning: '#7a4a00' }
const DARK = { investment: '#b2abbf', cash: '#433d51', edge: '#b2abbf', warning: '#f2c35b' }

const chart = (page: Page) => page.getByRole('img', { name: /^Net worth by month/ })
const heading = (page: Page, dollars: "today's" | 'future') =>
  page.getByRole('heading', { level: 2, name: `Net worth, before tax, in ${dollars} dollars`, exact: true })

/** A clock that runs, as a chart's transitions never end under one that stands still. */
async function create(page: Page, answers: Answers = SAVER) {
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await page.goto('./')
  await answer(page, answers)
  await submit(page)
}

/** How many pixels of the chart below `top` CSS pixels have the color. */
const painted = (page: Page, color: string, top = 0) =>
  chart(page).evaluate(
    (box, [hex, from]) => {
      const wanted = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
      let count = 0
      for (const canvas of box.querySelectorAll('canvas')) {
        const skipped = Math.round((from * canvas.height) / box.clientHeight)
        if (!canvas.width || canvas.height <= skipped) continue
        const { data } = canvas.getContext('2d')!.getImageData(0, skipped, canvas.width, canvas.height - skipped)
        for (let at = 0; at < data.length; at += 4) {
          if (data[at + 3] === 255 && wanted.every((value, channel) => data[at + channel] === value)) count++
        }
      }
      return count
    },
    [color, top] as const,
  )

// Below the labels of the marks.
const PLOT_TOP = 48

/** Waits until the plot holds both areas in these colors. */
async function expectDrawn(page: Page, colors = LIGHT) {
  for (const color of [colors.investment, colors.cash, colors.edge]) {
    await expect.poll(() => painted(page, color, PLOT_TOP), color).toBeGreaterThan(100)
  }
}

/** The canvas covers its box exactly. */
const expectFitted = (page: Page) =>
  expect
    .poll(() =>
      chart(page).evaluate((box) => {
        const canvas = box.querySelector('canvas')!.getBoundingClientRect()
        return [canvas.width - box.clientWidth, canvas.height - box.clientHeight, box.clientWidth > 0]
      }),
    )
    .toEqual([0, 0, true])

const TITLE = /^[A-Z][a-z]+ (\d{4}) · age\s\d+$/

/**
 * Hovers, or taps on a touch screen, at a point given as a share of the chart's size, until the tooltip shows. A chart
 * that is still being drawn can miss the first try.
 */
async function point(page: Page, across: number, hasTouch: boolean) {
  await expect(async () => {
    await chart(page).scrollIntoViewIfNeeded()
    const { width, height } = (await chart(page).boundingBox())!
    const position = { x: width * across, y: height * 0.6 }
    if (hasTouch) await chart(page).tap({ position })
    else await chart(page).hover({ position })
    await expect(chart(page).getByText(TITLE)).toBeVisible({ timeout: 1000 })
  }).toPass()
}

test('draws both areas in the colors of the theme, under the verdict and over the table', async ({ page }) => {
  await create(page)

  await expect(heading(page, "today's")).toBeVisible()
  await expectDrawn(page)
  await expectFitted(page)
  // The line where the money runs short.
  await expect.poll(() => painted(page, LIGHT.warning, PLOT_TOP)).toBeGreaterThan(100)

  const top = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!.y
  expect(await top(heading(page, "today's"))).toBeGreaterThan(await top(page.getByText(/is left over in/)))
  expect(await top(page.getByRole('heading', { name: /^Year by year/ }))).toBeGreaterThan(await top(chart(page)))
  expect((await chart(page).boundingBox())!.height).toBe(page.viewportSize()!.width < 640 ? 256 : 320)
})

test('is an image labelled with its years, the verdict and where the values are', async ({ page }) => {
  await create(page, ANSWERS)

  await expect(chart(page)).toHaveAccessibleName(
    `Net worth by month, 2027 to 2054. ${RESULT} In December 2054: Investments $0, Cash $0, Net worth $0. The table below lists the values.`,
  )
})

test('follows the dollar switch and the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await create(page)
  await expectDrawn(page)

  await page.getByRole('button', { name: 'Future dollars', exact: true }).click()
  await expect(heading(page, 'future')).toBeVisible()
  await expect(chart(page)).toHaveAccessibleName(/\$1,730,000 in total\. In December 2086: /)
  await expectDrawn(page)

  await page.emulateMedia({ colorScheme: 'dark' })
  await expectDrawn(page, DARK)
  await expect.poll(() => painted(page, LIGHT.cash)).toBe(0)
  await expect.poll(() => painted(page, DARK.warning, PLOT_TOP)).toBeGreaterThan(100)
})

test('shows on hover or tap the same figures as the table', async ({ page, hasTouch }) => {
  await create(page)
  await expectDrawn(page)

  const seen = new Set<string>()
  for (const across of [0.2, 0.45, 0.7]) {
    await point(page, across, hasTouch!)
    const title = chart(page).getByText(TITLE)
    await expect(title).toBeVisible()
    await expect.poll(async () => seen.has((await title.textContent())!)).toBe(false)
    const text = (await title.textContent())!
    seen.add(text)

    const [, month, year] = /^([A-Z][a-z]{2})[a-z]* (\d{4})/.exec(text)!
    const yearButton = page.getByRole('button', { name: new RegExp(`^${year} `) })
    if ((await yearButton.getAttribute('aria-expanded')) === 'false') await yearButton.click()
    const row = page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: `${month} ${year}`, exact: true }) })
    // Net worth first, and cash and investments last.
    const cells = await row.getByRole('cell').allTextContents()
    const figure = (label: string) =>
      chart(page).getByText(label, { exact: true }).locator('xpath=following-sibling::span')

    await expect(figure('Investments').last()).toHaveText(cells.at(-1)!)
    await expect(figure('Cash').last()).toHaveText(cells.at(-2)!)
    await expect(figure('Net worth')).toHaveText(cells[0]!)
  }
})

test('keeps working when the plan gets shorter than the month under the pointer', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await create(page)
  await expectDrawn(page)
  await point(page, 0.85, hasTouch!)
  const title = chart(page).getByText(TITLE)
  await expect(title).toBeVisible()

  // The pointer stays where it is.
  const age = page.getByRole('textbox', { name: 'Plan to age', exact: true })
  await age.fill('62')
  await age.blur()
  await expect(chart(page)).toHaveAccessibleName(/^Net worth by month, 2027 to 205[34]\./)
  await page.clock.runFor(1000)

  await point(page, 0.4, hasTouch!)
  await expect(title).toHaveText(/ 20[34]\d/)
})

test('keeps its size through resizing and through a hidden tab', async ({ page }) => {
  await create(page)
  await expectDrawn(page)

  await page.setViewportSize({ width: 1280, height: 720 })
  await expectFitted(page)
  await page.setViewportSize({ width: 393, height: 700 })
  await expectFitted(page)

  // Resized and switched while the results are the hidden side.
  await page.getByRole('tab', { name: 'Plan', exact: true }).click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 800, height: 700 })
  await page.getByRole('tab', { name: 'Results', exact: true }).click()

  await expectFitted(page)
  expect((await chart(page).boundingBox())!.width).toBeGreaterThan(700)
  await expectDrawn(page, DARK)
})

test('lets nothing lie over the tabs, its tooltip included', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 393, height: 700 })
  await create(page)
  await expectDrawn(page)
  await point(page, 0.5, hasTouch!)
  const title = chart(page).getByText(TITLE)
  await expect(title).toBeVisible()

  // The page is scrolled until the tooltip reaches under the tabs.
  const by = await title.evaluate((element) => element.getBoundingClientRect().top)
  const under = (await page.getByRole('tablist').boundingBox())!
  await page.evaluate((distance) => window.scrollBy(0, distance), by - under.y - 4)

  const where = await title.evaluate((element) => {
    let tooltip = element as HTMLElement
    while (tooltip.parentElement!.getAttribute('role') !== 'img') tooltip = tooltip.parentElement!
    // It lets the pointer through, which would hide it from the question of what is on top.
    tooltip.style.pointerEvents = 'auto'
    const tabs = document.querySelector('[role="tablist"]')!
    const [a, b] = [tooltip.getBoundingClientRect(), tabs.getBoundingClientRect()]
    const [left, right] = [Math.max(a.left, b.left), Math.min(a.right, b.right)]
    const [top, bottom] = [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)]
    return {
      overlaps: right > left && bottom > top,
      tabsOnTop: tabs.parentElement!.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
    }
  })
  expect(where).toEqual({ overlaps: true, tabsOnTop: true })
})

const legend = (page: Page) =>
  page.getByRole('heading', { level: 2, name: /^Net worth/ }).locator('xpath=following-sibling::ul')

const EVERY_SERIES = ['Investments', 'Retirement accounts', 'Cash', 'Property', 'Debts', 'Net worth']

async function openFinances(page: Page, context: BrowserContext, plan: object = fullFinances()) {
  // A notice that is still fading in would be checked for contrast halfway.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await openStored(page, context, plan)
  await expect(chart(page)).toBeVisible()
}

for (const [scheme, colors] of [
  ['light', { retirement: '#cbc5d6', property: '#f1eff4', debt: '#ffffff' }],
  ['dark', { retirement: '#5c536d', property: '#2d2937', debt: '#1e1b24' }],
] as const) {
  test(`names and draws six kinds of money, in the ${scheme} theme`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openFinances(page, context)

    await expect(legend(page).getByRole('listitem')).toHaveText(EVERY_SERIES)
    for (const color of Object.values(colors)) {
      await expect.poll(() => painted(page, color, PLOT_TOP), color).toBeGreaterThan(100)
    }
    await expectFitted(page)
    await checkScreen(page)
  })
}

test('lists only what the plan has: cash and net worth for cash alone', async ({ page, context }) => {
  const plan = fullFinances()
  await openFinances(page, context, { ...plan, accounts: plan.accounts.slice(0, 1), properties: [], loans: [] })

  await expect(legend(page).getByRole('listitem')).toHaveText(['Cash', 'Net worth'])
})

test('wraps the legend at 320px, with every entry whole and no sideways scrolling', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openFinances(page, context)

  const boxes = []
  for (const entry of await legend(page).getByRole('listitem').all()) boxes.push((await entry.boundingBox())!)

  expect(boxes).toHaveLength(6)
  expect(new Set(boxes.map((box) => box.y)).size).toBeGreaterThan(1)
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
  }
  // Above the plot, never over it.
  const plot = (await chart(page).boundingBox())!
  expect(Math.max(...boxes.map((box) => box.y + box.height))).toBeLessThanOrEqual(plot.y)
  await checkScreen(page)
})

test('lists a debt below zero in the tooltip, and net worth as assets less debts', async ({
  page,
  context,
  hasTouch,
}) => {
  await openFinances(page, context)
  await point(page, 0.2, hasTouch!)

  const figure = (label: string) =>
    chart(page).getByText(label, { exact: true }).locator('xpath=following-sibling::span').last()
  await expect(figure('Debts')).toHaveText(/^-\$[\d,]+$/)

  const values = []
  for (const label of EVERY_SERIES) values.push(Number((await figure(label).textContent())!.replace(/[$,]/g, '')))
  const net = values.pop()!
  // Each of the six figures is rounded on its own.
  expect(Math.abs(values.reduce((sum, value) => sum + value, 0) - net)).toBeLessThanOrEqual(3)
})

const NOTHING: Answers = { ...ANSWERS, cash: '0', investments: '0', income: '0', spending: '0' }
// Turns 96 in February 2027, the month the plan then ends before.
const ONE_MONTH: Answers = { ...ANSWERS, birthMonth: 'February', birthYear: '1931' }
const CHART_FILE = '**/assets/ProjectionChart-*.js'

/** The box under the heading, which holds the chart or what stands for it. */
const frame = (page: Page) =>
  page.getByRole('heading', { level: 2, name: /^Net worth/ }).locator('xpath=following-sibling::div')

const frameHeight = async (page: Page) => (await frame(page).boundingBox())!.height

const expectedHeight = (page: Page) => (page.viewportSize()!.width < 640 ? 256 : 320)

test('with nothing entered says so, in a box of the same height', async ({ page }) => {
  await create(page, NOTHING)

  await expect(frame(page).getByText('Nothing to chart yet', { exact: true })).toBeVisible()
  await expect(chart(page)).toHaveCount(0)
  expect(await frameHeight(page)).toBe(expectedHeight(page))
})

test('draws points for a plan of one month, which has no line to draw', async ({ page }) => {
  await create(page, ONE_MONTH)

  await expect(chart(page)).toHaveAccessibleName(/^Net worth by month, 2027 to 2027\./)
  // Nothing else in the plot has the color of the edges: there are no lines, no hatching and no marks.
  await expect.poll(() => painted(page, LIGHT.edge, PLOT_TOP)).toBeGreaterThan(20)
})

test('draws with no transition when reduced motion is asked for', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Under a clock that stands still no transition ends, so only a chart without one shows its points.
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
  await answer(page, ONE_MONTH)
  await submit(page)

  await expect.poll(() => painted(page, LIGHT.edge, PLOT_TOP)).toBeGreaterThan(20)
})

test('says when it cannot be drawn, and leaves the table', async ({ page, guard }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => {
      throw new Error('no canvas here')
    }
  })
  await create(page)

  await expect(frame(page).getByRole('alert')).toHaveText(
    "The chart couldn't load. The table below has the same figures.",
  )
  await expect(frame(page).getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
  await expect(page.getByRole('table')).toBeVisible()
  expect(await frameHeight(page)).toBe(expectedHeight(page))
  await guard.expectAndClear('no canvas here')
})

/** As in a browser without service workers. */
const withoutServiceWorkers = (context: BrowserContext) =>
  context.addInitScript(() => delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker)

// Without an offline copy, so that the chart's file comes from the network or not at all.
test.describe('with no offline copy', () => {
  test.beforeEach(({ context }) => withoutServiceWorkers(context))

  test('holds its place while its code arrives', async ({ page, context }) => {
    let arrive = () => {}
    const arrival = new Promise<void>((resolve) => (arrive = resolve))
    await context.route(CHART_FILE, async (route) => {
      await arrival
      await route.continue()
    })
    await create(page)

    await expect(frame(page).locator('[data-slot="skeleton"]')).toBeVisible()
    expect(await frameHeight(page)).toBe(expectedHeight(page))
    const tableTop = async () => (await page.getByRole('table').boundingBox())!.y
    const before = await tableTop()

    arrive()
    await expectDrawn(page)
    expect(await frameHeight(page)).toBe(expectedHeight(page))
    expect(await tableTop()).toBe(before)
  })

  test('says when its code cannot be loaded, offers a reload and leaves the table', async ({
    page,
    context,
    guard,
    browserName,
  }) => {
    await context.route(CHART_FILE, (route) => route.abort())
    let loads = 0
    page.on('load', () => loads++)

    await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
    await page.goto('./')
    // A part of the app that cannot load makes it reload once, by itself.
    await expect.poll(() => loads).toBe(2)
    await createPlan(page)

    const failure = frame(page).getByRole('alert')
    await expect(failure).toHaveText("The chart couldn't load. The table below has the same figures.")
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.getByRole('row').nth(1)).toBeVisible()
    expect(await frameHeight(page)).toBe(expectedHeight(page))
    expect(loads).toBe(2)

    await frame(page).getByRole('button', { name: 'Reload', exact: true }).click()
    await expect.poll(() => loads).toBe(3)
    await expect(failure).toBeVisible()
    expect(loads).toBe(3)
    // What each engine logs for a file that does not arrive.
    const logged =
      browserName === 'webkit' ? ['Importing a module script failed'] : ['ProjectionChart', 'Failed to load resource']
    for (const message of logged) await guard.expectAndClear(message)
  })
})

const offline = test.extend<{ server: StaticServer }>({
  // Playwright reads fixture dependencies from this pattern, even when there are none.
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, provide) => {
    const server = await startStaticServer('dist')
    await provide(server)
    await server.stop()
  },
  baseURL: async ({ server }, provide) => provide(server.url),
})

offline('draws on a first visit that goes offline before the plan is made', async ({ page, context, server }) => {
  // A worker's own downloading would leave the file in the browser's cache, and hide a missing preload.
  await withoutServiceWorkers(context)
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await page.goto('./')
  await answer(page, SAVER)
  await page.waitForLoadState('networkidle')
  await server.stop()
  await expect(fetch(server.url)).rejects.toThrow()

  await submit(page)

  await expectDrawn(page)
})
