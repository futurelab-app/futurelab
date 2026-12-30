import type { Locator, Page } from '@playwright/test'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { answer, ANSWERS, submit, type Answers } from './starter'

// Born January 1992, saving until retiring at 60.
const SAVER: Answers = {
  birthMonth: 'January',
  birthYear: '1992',
  retirementAge: '60',
  cash: '20,000',
  investments: '100,000',
  income: '60,000',
  spending: '36,000',
}

const NOTHING: Answers = { ...ANSWERS, cash: '0', investments: '0', income: '0', spending: '0' }

const shortBy = (total: string) => `Money runs short in March 2074 (age 82), ${total} in total.`
const leftOver = (amount: string) => `${amount} is left over in 2027. It stays in cash until you choose. Before tax.`
const ZERO = 'Cash earns 0% unless you change it.'
const MEANS = "Today's dollars means January 2027 dollars."

const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })
const segment = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const todays = (page: Page) => segment(page, "Today's dollars")
const future = (page: Page) => segment(page, 'Future dollars')
// Safari moves to buttons with Option and Tab.
const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function create(page: Page, answers: Answers = SAVER, today = '2027-01-15') {
  await page.clock.setFixedTime(new Date(`${today}T12:00:00`))
  await page.goto('./')
  await answer(page, answers)
  await submit(page)
}

async function expectDollars(page: Page, mode: 'today' | 'future') {
  const today = mode === 'today'
  await expect(todays(page)).toHaveAttribute('aria-pressed', String(today))
  await expect(future(page)).toHaveAttribute('aria-pressed', String(!today))
  await expect(sentence(page, `Before tax · ${today ? "Today's" : 'Future'} dollars`)).toBeVisible()
  await expect(sentence(page, 'Taxes will make this look worse.')).toBeVisible()
  await expect(sentence(page, shortBy(today ? '$459,000' : '$1,730,000'))).toBeVisible()
  await expect(sentence(page, leftOver(today ? '$24,000' : '$24,274'))).toBeVisible()
  await expect(sentence(page, ZERO)).toBeVisible()
  await expect(sentence(page, MEANS)).toHaveCount(today ? 1 : 0)
}

test("one switch changes the verdict and the note, starting in today's dollars", async ({ page }) => {
  await create(page)
  await expectDollars(page, 'today')

  await future(page).click()
  await expectDollars(page, 'future')

  // One kind is always selected.
  await future(page).click()
  await expectDollars(page, 'future')

  await page.reload()
  await expectDollars(page, 'future')
  expect(await page.evaluate(() => localStorage.getItem('futurelab.dollarMode'))).toBe('future')

  await todays(page).click()
  await page.reload()
  await expectDollars(page, 'today')
})

test('the switch works by keyboard', async ({ page }) => {
  await create(page)

  await todays(page).focus()
  await page.keyboard.press('ArrowRight')
  await expect(future(page)).toBeFocused()
  await page.keyboard.press('Space')

  await expectDollars(page, 'future')
})

test("a stored choice that is not one of the two gives today's dollars", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('futurelab.dollarMode', 'nominal'))
  await create(page)

  await expectDollars(page, 'today')
})

test("blocked storage gives today's dollars, says nothing, and the switch still works", async ({ page }) => {
  await page.addInitScript(() => {
    for (const method of ['getItem', 'setItem'] as const) {
      const real = Storage.prototype[method] as (this: Storage, ...args: string[]) => string | null
      Storage.prototype[method] = function (this: Storage, ...args: string[]) {
        if (args[0] === 'futurelab.dollarMode') throw new DOMException('blocked', 'SecurityError')
        return real.apply(this, args) as string & void
      }
    }
  })
  await create(page)
  await expectDollars(page, 'today')

  await future(page).click()
  await expectDollars(page, 'future')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('with nothing entered the switch is off and there is no note', async ({ page }) => {
  await create(page, NOTHING)

  await expect(sentence(page, 'Nothing to project yet.')).toBeVisible()
  await expect(todays(page)).toBeDisabled()
  await expect(future(page)).toBeDisabled()
  await expect(page.getByText(/left over/)).toHaveCount(0)
})

test('at 320px the two choices are both on screen and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await create(page)

  for (const choice of [todays(page), future(page)]) {
    const box = (await choice.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0)
})

const region = (page: Page) => page.getByRole('region', { name: /^Year by year/ })
// The buttons that open a year in place. Each year also has one for its breakdown.
const yearButtons = (page: Page) => region(page).locator('button[aria-expanded]')
const yearButton = (page: Page, year: number) => region(page).getByRole('button', { name: new RegExp(`^${year} `) })
const rowNames = (page: Page) => region(page).getByRole('rowheader')
const tableRow = (page: Page, name: RegExp) =>
  region(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name }) })
const cells = (page: Page, name: RegExp) => tableRow(page, name).getByRole('cell')

/** Goes to a side of the page where the two are on tabs. */
async function showSide(page: Page, name: 'Plan' | 'Results') {
  const tab = page.getByRole('tab', { name, exact: true })
  // Asked of the window, because after a resize the tabs take a moment to appear.
  if (page.viewportSize()!.width < 1024) await tab.click()
}

test('has one row for each year, in either kind of dollars', async ({ page }) => {
  await create(page)

  await expect(
    page.getByRole('heading', { level: 2, name: "Year by year, before tax, in today's dollars", exact: true }),
  ).toBeVisible()
  await expect(region(page).getByRole('columnheader')).toHaveText([
    'Year',
    'Net worth',
    'Income',
    'Spending',
    'Left over',
    'Shortfall',
    'Growth after fees',
    'Cash',
    'Investments',
  ])
  // Born January 1992, so 2027 to 2086.
  await expect(yearButtons(page)).toHaveCount(60)
  await expect(tableRow(page, /^2027 /).getByRole('rowheader')).toHaveText('2027age 35Details')
  await expect(cells(page, /^2027 /)).toHaveText([
    '$146,609',
    '$60,000',
    '$36,000',
    '$24,000',
    '–none',
    '$5,920',
    '$43,194',
    '$103,415',
  ])
  await expect(sentence(page, 'Rounded to the nearest dollar, so a row can differ by $1.')).toBeVisible()
  await expect(page.getByText(/Future dollars add up\.$/)).toBeVisible()

  await future(page).click()

  await expect(
    page.getByRole('heading', { level: 2, name: 'Year by year, before tax, in future dollars', exact: true }),
  ).toBeVisible()
  await expect(cells(page, /^2027 /)).toHaveText([
    '$150,274',
    '$60,684',
    '$36,411',
    '$24,274',
    '–none',
    '$6,000',
    '$44,274',
    '$106,000',
  ])
  await expect(page.getByText(/Future dollars add up\.$/)).toHaveCount(0)
})

test('opens years in place, and they stay open and in order across a switch and a change', async ({ page }) => {
  await create(page)
  await future(page).click()

  await yearButton(page, 2027).click()

  await expect(yearButton(page, 2027)).toHaveAttribute('aria-expanded', 'true')
  await expect(yearButtons(page)).toHaveCount(60)
  await expect(rowNames(page)).toHaveCount(72)
  await expect(rowNames(page).nth(1)).toHaveText('Jan 2027')
  await expect(rowNames(page).nth(12)).toHaveText('Dec 2027')
  await expect(rowNames(page).nth(13)).toHaveText('2028age 36Details')
  await expect(cells(page, /^Jan 2027$/)).toHaveText([
    /^\$/,
    '$5,000',
    '$3,000',
    '$2,000',
    '–none',
    /^\$/,
    '$22,000',
    '$100,487',
  ])

  await yearButton(page, 2029).click()
  await expect(rowNames(page)).toHaveCount(84)
  const names = await rowNames(page).allTextContents()

  await todays(page).click()
  await expect(cells(page, /^Jan 2027$/).nth(1)).toHaveText('$5,000')
  expect(await rowNames(page).allTextContents()).toEqual(names)

  await showSide(page, 'Plan')
  const inflation = page.getByLabel('Inflation per year', { exact: true })
  await inflation.fill('3')
  await inflation.blur()
  await showSide(page, 'Results')
  await expect(sentence(page, "Today's dollars means January 2027 dollars.")).toBeVisible()
  await expect(cells(page, /^2028 /).nth(2)).toHaveText(/^\$36,/)
  expect(await rowNames(page).allTextContents()).toEqual(names)

  await yearButton(page, 2027).click()
  await expect(yearButton(page, 2027)).toHaveAttribute('aria-expanded', 'false')
  await expect(rowNames(page)).toHaveCount(72)
})

test('marks a shortfall with a surface, an icon and the amount', async ({ page }) => {
  await create(page)

  // Money runs out in March 2074.
  const short = tableRow(page, /^2074 /)
  await expect(short.getByRole('cell').nth(4)).toHaveText(/^\$[\d,]+$/)
  await expect(short.getByRole('cell').nth(4).locator('svg')).toHaveCount(1)
  const surface = (name: RegExp) =>
    tableRow(page, name)
      .getByRole('rowheader')
      .evaluate((header) => getComputedStyle(header).backgroundColor)
  expect(await surface(/^2074 /)).not.toBe(await surface(/^2027 /))
  await expect(
    cells(page, /^2027 /)
      .nth(4)
      .getByText('none'),
  ).toBeAttached()
})

test('has no shortfall column when nothing runs short', async ({ page }) => {
  await create(page, { ...SAVER, spending: '0' })

  await expect(region(page).getByRole('columnheader')).toHaveCount(8)
  await expect(region(page).getByRole('columnheader', { name: 'Shortfall' })).toHaveCount(0)
})

test('labels a first and a last year that are not full', async ({ page }) => {
  await create(page, { ...ANSWERS, birthMonth: 'June' }, '2027-03-15')

  await expect(yearButtons(page).first()).toHaveAccessibleName(/^2027 · Mar–Dec \(10 months\) age/)
  await expect(yearButtons(page).last()).toHaveAccessibleName(/^2055 · Jan–May \(5 months\) age/)
})

test('says "1 month" for a single month', async ({ page }) => {
  await create(page, { ...ANSWERS, birthMonth: 'February' })

  await expect(yearButtons(page).last()).toHaveAccessibleName(/^2055 · Jan \(1 month\) age/)
  await yearButtons(page).last().click()
  await expect(rowNames(page).last()).toHaveText('Jan 2055')
})

test('keeps the month count of a year that is not full together, on a line of its own', async ({ page }) => {
  await create(page, { ...ANSWERS, birthMonth: 'February' })

  const count = yearButtons(page).last().getByText('(1 month)', { exact: true })
  const lines = await count.evaluate((element) => {
    const text = document.createRange()
    text.selectNodeContents(element)
    const [own, ...more] = text.getClientRects()
    // Below the first line of the name, which holds the year.
    return {
      more: more.length,
      below: own!.top >= element.parentElement!.getBoundingClientRect().top + own!.height / 2,
    }
  })
  expect(lines).toEqual({ more: 0, below: true })
})

test('shows every row of a plan longer than 80 years', async ({ page }) => {
  // Sixteen years old, with the plan running to 120.
  await create(page, { ...SAVER, birthYear: '2011' })
  await expect(yearButtons(page)).toHaveCount(79)
  await showSide(page, 'Plan')
  const endAge = page.getByLabel('Plan to age', { exact: true })
  await endAge.fill('120')
  await endAge.blur()
  await showSide(page, 'Results')

  await expect(yearButtons(page)).toHaveCount(104)
  await expect(yearButtons(page).last()).toHaveAccessibleName(/^2130 /)
})

test('shows no table with nothing entered', async ({ page }) => {
  await create(page, NOTHING)

  await expect(sentence(page, 'Nothing to project yet.')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /^Year by year/ })).toHaveCount(0)
})

test('scrolls sideways inside its own region, with the years staying put, at 320px', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await create(page)
  await yearButton(page, 2027).click()

  expect(await sideways(page)).toBeLessThanOrEqual(0)
  const hidden = () => region(page).evaluate((element) => element.scrollWidth - element.clientWidth)
  expect(await hidden()).toBeGreaterThan(0)
  const year = async () => (await yearButton(page, 2027).boundingBox())!.x
  const before = await year()

  // Reached by keyboard, as Safari only scrolls with the arrow keys what was reached that way.
  await page.getByRole('button', { name: 'Save choice', exact: true }).focus()
  await page.keyboard.press(tabKey(browserName))
  await expect(region(page)).toBeFocused()
  // Held for a moment each time: WebKit drops a scroll from a key that goes up at once.
  for (let press = 0; press < 5; press++) await page.keyboard.press('ArrowRight', { delay: 100 })

  await expect.poll(() => region(page).evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await region(page).evaluate((element) => (element.scrollLeft = element.scrollWidth))
  expect(await year()).toBe(before)
  expect(await sideways(page)).toBeLessThanOrEqual(0)
})

test('adds up every column of a plan with every kind of money, and scrolls them at 320px', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await openStored(page, context, fullFinances())
  await future(page).click()

  await expect(region(page).getByRole('columnheader')).toHaveText([
    'Year',
    'Net worth',
    'Income',
    'Spending',
    'Loan payments',
    'Left over',
    'Shortfall',
    'Growth after fees',
    'Cash',
    'Investments',
    'Retirement accounts',
    'Property',
    'Owed',
  ])
  await expect(sentence(page, 'Changes in property value and loan interest have no column.')).toBeVisible()

  await yearButton(page, 2027).click()
  for (const name of [/^2027 /, /^Jan 2027$/]) {
    const texts = await cells(page, name).allTextContents()
    const [netWorth] = texts
    const [cash, investments, retirement, property, owed] = texts.slice(-5)
    const dollars = (text: string) => Number(text.replace(/[$,]/g, ''))
    const sum = [cash!, investments!, retirement!, property!].reduce((total, text) => total + dollars(text), 0)
    // Each figure is rounded on its own.
    expect(Math.abs(sum - dollars(owed!) - dollars(netWorth!))).toBeLessThanOrEqual(2)
  }

  expect(await sideways(page)).toBeLessThanOrEqual(0)
  const year = async () => (await yearButton(page, 2027).boundingBox())!.x
  const before = await year()
  expect(await region(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0)
  await region(page).evaluate((element) => (element.scrollLeft = element.scrollWidth))
  expect(await year()).toBe(before)
  await expect(yearButton(page, 2027)).toBeInViewport({ ratio: 1 })
  await expect(cells(page, /^2027 /).last()).toBeInViewport()
})

/** Whether nothing lies over any part of the button. */
const uncovered = (button: Locator) =>
  button.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    // The middle of each side, as a rounded corner is not part of the button.
    return [
      [(left + right) / 2, top + 1],
      [(left + right) / 2, bottom - 1],
      [left + 1, (top + bottom) / 2],
      [right - 1, (top + bottom) / 2],
    ].every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)))
  })

for (const { title, width, height, fixed, banner } of [
  { title: 'in the region with a fixed header', width: 1280, height: 720, fixed: true, banner: true },
  // The banner's own margin would otherwise make up for a header that had none.
  { title: 'in that region with no banner over the window', width: 1280, height: 720, fixed: true, banner: false },
  { title: 'on a phone', width: 393, height: 700, fixed: false, banner: true },
]) {
  for (const across of ['start', 'end'] as const) {
    test(`never hides a focused year, ${title}, scrolled to the ${across}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height })
      await create(page)
      if (!banner) {
        await expect(region(page)).toBeVisible()
        await page.evaluate(() => document.documentElement.style.setProperty('--covered-top', '0px'))
      }
      // The block that stays on screen above the table.
      const above = fixed ? region(page).getByRole('columnheader').first() : page.getByRole('tablist')
      const scrollAcross = () =>
        region(page).evaluate((element, to) => (element.scrollLeft = to === 'end' ? element.scrollWidth : 0), across)
      // Puts the button where the block above the table covers it, or just below what is on screen.
      const moveAway = (button: Locator, to: 'above' | 'below') =>
        button.evaluate(
          (element, [place, inRegion]) => {
            if (inRegion) {
              const scroller = element.closest('[role="region"]')!
              scroller.scrollIntoView({ block: 'center' })
              const { top } = element.getBoundingClientRect()
              const box = scroller.getBoundingClientRect()
              scroller.scrollTop += top - (place === 'above' ? box.top : box.bottom) - 4
              return
            }
            const { top } = element.getBoundingClientRect()
            // Just under the top edge of the window, or just past its bottom edge.
            window.scrollBy(0, place === 'above' ? top - 4 : top - window.innerHeight - 4)
          },
          [to, fixed] as const,
        )

      const details = (year: number) => region(page).getByRole('button', { name: `Details for ${year}`, exact: true })
      for (const [from, key, place] of [
        [details(2040), `Shift+${tabKey(browserName)}`, 'above'],
        [details(2039), tabKey(browserName), 'below'],
      ] as const) {
        const to = 2040
        await scrollAcross()
        const button = yearButton(page, to)
        await from.evaluate((element) => element.focus({ preventScroll: true }))
        await moveAway(button, place)

        await page.keyboard.press(key)

        await expect(button).toBeFocused()
        await expect(button).toBeInViewport({ ratio: 1 })
        await expect.poll(() => uncovered(button), `reached with ${key}`).toBe(true)
        const top = (await above.boundingBox())!
        // Room for the outline.
        expect((await button.boundingBox())!.y - top.y - top.height).toBeGreaterThanOrEqual(4)
      }
    })
  }
}

test('keeps the header of the region in view while its rows scroll, only on a wide screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await create(page)
  const header = region(page).getByRole('columnheader', { name: 'Income' })
  const offset = async () => (await header.boundingBox())!.y - (await region(page).boundingBox())!.y

  expect((await region(page).boundingBox())!.height).toBeLessThanOrEqual(640)
  await region(page).evaluate((element) => (element.scrollTop = 500))
  expect(await offset()).toBeLessThanOrEqual(1)

  await page.setViewportSize({ width: 393, height: 700 })
  await expect.poll(async () => (await region(page).boundingBox())!.height).toBeGreaterThan(2_000)
})

const howCalculated = (page: Page) => page.getByRole('button', { name: 'How this is calculated', exact: true })
const leavesOut = (page: Page) => page.getByRole('heading', { level: 3, name: 'What this leaves out', exact: true })

test('says how it is calculated and what is left out, opened by keyboard and closed again on a reload', async ({
  page,
}) => {
  await create(page)
  await expect(howCalculated(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(leavesOut(page)).toHaveCount(0)

  await howCalculated(page).focus()
  await page.keyboard.press('Enter')

  await expect(howCalculated(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(leavesOut(page)).toBeVisible()
  const panel = page.locator('[data-slot="collapsible-content"]')
  await expect(panel.getByRole('listitem')).toHaveText([
    'The projection is calculated month by month.',
    'Paycheck savings come out before spending.',
    'Spending and loan payments come from cash first, then your other accounts in the order you added them, and never from a 529.',
    'Other savings and leftover cash use only what remains.',
    'Money left over first refills cash to the amount you set, then goes to your other savings in order, then to the place you chose.',
    'Property counts in net worth and is never spent.',
    "A loan's payments stop when it is paid off.",
    '“Until age 95” means up to the month you turn 95.',
    'Taxes, so real results will be worse',
    'Penalties for taking retirement money early',
    'Yearly contribution limits',
    'Employer matches with more than one step, employer money you get without saving, and yearly corrections of an uneven match',
    'Extra loan payments, changing interest rates and interest that builds up daily',
    'Social Security or pension calculation',
    'Market ups and downs (returns are the same every month)',
    'Linking a home to its mortgage, or selling property',
    'Stock compensation',
    'More than one person',
  ])

  await page.reload()
  await expect(howCalculated(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(leavesOut(page)).toHaveCount(0)
})

for (const width of [320, 1280]) {
  test(`wraps the notes at a comfortable width, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 })
    await create(page)
    await howCalculated(page).click()

    const notes = (await page.locator('[data-slot="collapsible-content"]').boundingBox())!
    const results = (await region(page).boundingBox())!
    // On a wide screen the notes stay narrower than the results they sit under.
    if (width === 1280) expect(notes.width).toBeLessThan(results.width)
    else expect(notes.width).toBeLessThanOrEqual(results.width)
    const measure = await page
      .locator('[data-slot="collapsible-content"]')
      .evaluate((content) => parseFloat(getComputedStyle(content.parentElement!).maxWidth))
    expect(notes.width).toBeLessThanOrEqual(measure)
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })
}

test('turns the switch off and shows no table or notes when there are no results', async ({ page }) => {
  // A trillion dollars growing for 79 years passes the largest number that can be exact.
  await create(page, { ...ANSWERS, birthYear: '2011', investments: '1,000,000,000,000' })

  await expect(page.getByRole('alert')).toHaveText(
    'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.',
  )
  await expect(todays(page)).toBeDisabled()
  await expect(future(page)).toBeDisabled()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(howCalculated(page)).toHaveCount(0)
})

for (const width of [393, 1280]) {
  test(`scrolls the table under the banner, never over it, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await create(page)
    // Room below the table, so that the page can scroll a row all the way up.
    await howCalculated(page).click()

    for (const part of [region(page).getByRole('columnheader').first(), yearButton(page, 2030)]) {
      // The middle of the part is brought under the banner, which stays at the top of the window.
      await part.evaluate((element) => {
        const { top, height } = element.getBoundingClientRect()
        window.scrollBy(0, top + height / 2 - 10)
      })

      await expect
        .poll(() =>
          part.evaluate((element) => {
            const { left, width, top, height } = element.getBoundingClientRect()
            const hit = document.elementFromPoint(left + width / 2, top + height / 2)
            return top + height / 2 < 20 && !element.closest('[role="region"]')!.contains(hit)
          }),
        )
        .toBe(true)
    }
  })
}
