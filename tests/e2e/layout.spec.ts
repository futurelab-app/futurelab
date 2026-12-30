import type { Locator, Page } from '@playwright/test'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen } from './screens'
import { answer, ANSWERS, createPlan, RESULT, submit } from './starter'

const COMPACT = 'Short from December 2028 (age 68) · Before tax'
const SKIP = 'Skip to results'
const TOO_LARGE =
  'These numbers grow too large to calculate. Check your inflation, growth and interest rates, returns and amounts.'

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const compact = (page: Page) => page.getByRole('button', { name: COMPACT, exact: true })
const skipLink = (page: Page) => page.getByRole('button', { name: SKIP, exact: true })
const verdict = (page: Page) => page.getByText(RESULT, { exact: true })
const aboutYou = (page: Page) => page.getByRole('heading', { level: 2, name: 'About you', exact: true })
const notice = (page: Page) => page.getByText('Not ready for real data. Use made-up numbers.')
const focused = (page: Page) => page.locator(':focus')

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const scrolled = (page: Page) => page.evaluate(() => window.scrollY)

// Safari moves to buttons with Option and Tab.
const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  await page.goto('./')
}

async function openPlan(page: Page, width: number, height: number) {
  await open(page, width, height)
  await createPlan(page)
}

const box = async (locator: Locator) => (await locator.boundingBox())!

/** Room to scroll, which a short page does not have. Set from script, as the security policy allows. */
const lengthen = (page: Page) =>
  page
    .locator('[data-slot="tabs-content"]')
    .last()
    .evaluate((results) => (results.style.paddingBottom = '1500px'))

test('at 1024px the plan and the results sit side by side, with no tabs', async ({ page }) => {
  await openPlan(page, 1024, 768)

  await expect(aboutYou(page)).toBeVisible()
  await expect(verdict(page)).toBeVisible()
  await expect(page.getByRole('tablist')).toHaveCount(0)
  await expect(page.getByRole('tabpanel')).toHaveCount(0)
  await expect(compact(page)).toHaveCount(0)

  const heading = await box(aboutYou(page))
  const sentence = await box(verdict(page))
  expect(sentence.x).toBeGreaterThanOrEqual(heading.x + 384)
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  // One announcement for a new verdict.
  await expect(page.locator('[aria-live="polite"]', { has: verdict(page) })).toHaveCount(1)
})

test('at 1023px there are two tabs, and the compact verdict is on both', async ({ page }) => {
  await openPlan(page, 1023, 768)

  await expect(page.getByRole('tab')).toHaveText(['Plan', 'Results'])
  await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'true')
  await expect(compact(page)).toBeVisible()
  await expect(verdict(page)).toBeVisible()
  await expect(aboutYou(page)).toBeHidden()
  await expect(page.locator('[aria-live="polite"]', { has: compact(page) })).toHaveCount(1)
  await expect(page.locator('[aria-live="polite"]', { has: verdict(page) })).toHaveCount(0)

  await tab(page, 'Plan').click()

  await expect(aboutYou(page)).toBeVisible()
  await expect(verdict(page)).toBeHidden()
  await expect(compact(page)).toBeVisible()

  await compact(page).click()

  await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'true')
  await expect(focused(page)).toContainText(RESULT)
})

test('the tabs lie in a row, and the selected one is underlined', async ({ page }) => {
  await openPlan(page, 393, 700)

  const plan = await box(tab(page, 'Plan'))
  const results = await box(tab(page, 'Results'))
  expect(results.y).toBe(plan.y)
  expect(results.x).toBeGreaterThanOrEqual(plan.x + plan.width)

  const underline = (name: string) =>
    tab(page, name).evaluate((element) => {
      const { opacity, height } = getComputedStyle(element, '::after')
      return [opacity, height]
    })
  await expect.poll(() => underline('Results')).toEqual(['1', '2px'])
  await expect.poll(() => underline('Plan')).toEqual(['0', '2px'])
})

test('shows the saved facts on the plan side', async ({ page }) => {
  await openPlan(page, 1280, 720)

  await expect(page.getByLabel('Birth month')).toHaveValue('1')
  await expect(page.getByLabel('Birth year')).toHaveValue('1960')
  await expect(page.getByLabel('Retirement age')).toHaveValue('67')
  await expect(page.getByLabel('Plan to age')).toHaveValue('95')
  await expect(
    page.getByText('Plan starts January 2027. Balances are as of the start of that month.', { exact: true }),
  ).toBeVisible()
})

for (const width of [393, 1280]) {
  test(`puts focus on the verdict after the starter form, ${width}px wide`, async ({ page }) => {
    await openPlan(page, width, 700)

    await expect(focused(page)).toContainText(RESULT)
    await expect(verdict(page)).toBeInViewport({ ratio: 1 })

    // Only after the starter form: a later visit leaves focus alone.
    await page.reload()
    await expect(verdict(page)).toBeVisible()
    await expect(focused(page)).toHaveCount(0)
  })
}

test('works by keyboard: the skip link, the compact verdict, the tabs and arrow keys', async ({
  page,
  browserName,
}) => {
  await openPlan(page, 393, 700)
  await page.reload()
  await expect(verdict(page)).toBeVisible()
  const next = () => page.keyboard.press(tabKey(browserName))

  await next()
  await expect(skipLink(page)).toBeFocused()
  expect((await box(skipLink(page))).height).toBeGreaterThan(20)
  await next()
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused()
  await next()
  await expect(compact(page)).toBeFocused()
  await next()
  await expect(tab(page, 'Results')).toBeFocused()

  await page.keyboard.press('ArrowLeft')
  await expect(tab(page, 'Plan')).toBeFocused()
  await expect(tab(page, 'Plan')).toHaveAttribute('aria-selected', 'true')
  await expect(aboutYou(page)).toBeVisible()

  await next()
  await expect(focused(page)).toHaveRole('tabpanel')
  await expect(focused(page)).toContainText('About you')
})

for (const width of [393, 1280]) {
  test(`the skip link moves focus to the results, ${width}px wide`, async ({ page, browserName }) => {
    await openPlan(page, width, 700)
    await page.reload()
    await expect(verdict(page)).toBeVisible()
    if (width < 1024) await tab(page, 'Plan').click()
    const address = page.url()

    await skipLink(page).focus()
    await page.keyboard.press(browserName === 'webkit' ? 'Space' : 'Enter')

    await expect(focused(page)).toContainText(RESULT)
    await expect(verdict(page)).toBeInViewport({ ratio: 1 })
    expect(page.url()).toBe(address)
  })
}

test('keeps both sides in the page across tabs and widths', async ({ page }) => {
  await openPlan(page, 393, 700)
  // Stands for text typed into a field, which a side that was rebuilt would lose.
  await page.locator('#retirementAge').evaluate((element) => (element.dataset.kept = 'yes'))
  const kept = page.locator('#retirementAge[data-kept="yes"]')

  await tab(page, 'Plan').click()
  await tab(page, 'Results').click()
  await expect(kept).toHaveCount(1)

  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(page.getByRole('tablist')).toHaveCount(0)
  await expect(kept).toBeVisible()

  await page.setViewportSize({ width: 393, height: 700 })
  await expect(page.getByRole('tablist')).toBeVisible()
  await expect(kept).toHaveCount(1)
})

// The largest takes a trillion dollars a year, far past any real plan.
for (const spending of ['100,000,000', '1,000,000,000,000']) {
  test(`fits 320px without sideways scrolling, spending ${spending} a year`, async ({ page }) => {
    await open(page, 320, 640)
    await answer(page, { ...ANSWERS, spending })
    await submit(page)
    const sentence = page.getByText(/^Money runs short in .* in total\.$/)
    await expect(sentence).toBeVisible()
    await page.evaluate(() => document.fonts.ready)

    expect(await sideways(page)).toBeLessThanOrEqual(0)
    const amount = await sentence.evaluate((element) => {
      const text = element.firstChild!
      const content = text.textContent!
      const start = content.indexOf('$')
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, content.indexOf(' ', start))
      const column = element.parentElement!
      return { lines: range.getClientRects().length, past: column.scrollWidth - column.clientWidth }
    })
    // The amount stays on one line, and only the unreal one is wider than the screen.
    expect(amount.lines).toBe(1)
    if (spending === '100,000,000') expect(amount.past).toBeLessThanOrEqual(0)

    await tab(page, 'Plan').click()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })
}

test('fits 320px with property and debts, which the verdict names as left out', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))
  const plan = fullFinances()
  // Little enough to spend that the money lasts.
  await openStored(page, context, { ...plan, expenses: [{ ...plan.expenses[0]!, amountCents: 1_000_000 }] })

  await expect(page.getByText(/ Property and debts are not in this figure\.$/)).toBeVisible()
  await page.getByRole('button', { name: /^2027 / }).click()

  await checkScreen(page)
})

test('keeps the notice, the compact verdict and the tabs in view while the page scrolls', async ({ page }) => {
  await openPlan(page, 393, 700)
  await lengthen(page)

  await page.evaluate(() => window.scrollTo(0, 800))

  await expect(notice(page)).toBeInViewport({ ratio: 1 })
  await expect(compact(page)).toBeInViewport({ ratio: 1 })
  await expect(tab(page, 'Plan')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('heading', { level: 1 })).not.toBeInViewport()
})

test('keeps the notice and the plan side in view on a wide screen', async ({ page }) => {
  await openPlan(page, 1280, 720)
  await lengthen(page)

  await page.evaluate(() => window.scrollTo(0, 800))

  await expect(notice(page)).toBeInViewport({ ratio: 1 })
  await expect(aboutYou(page)).toBeInViewport({ ratio: 1 })
  const banner = await box(notice(page))
  expect((await box(aboutYou(page))).y).toBeGreaterThan(banner.y + banner.height)
})

for (const width of [393, 1280]) {
  test(`keeps nothing in place in a window under 480px high, ${width}px wide`, async ({ page }) => {
    await openPlan(page, width, 479)
    await lengthen(page)

    await page.evaluate(() => window.scrollTo(0, 800))

    await expect(notice(page)).not.toBeInViewport()
    await expect(page.getByText('About you')).not.toBeInViewport()
    if (width < 1024) await expect(compact(page)).not.toBeInViewport()
  })
}

test('focusing the tabs or the compact verdict does not move the page', async ({ page, browserName }) => {
  await openPlan(page, 393, 700)
  await page.reload()
  await expect(verdict(page)).toBeVisible()
  await lengthen(page)
  await page.evaluate(() => window.scrollTo(0, 800))
  const before = await scrolled(page)
  expect(before).toBeGreaterThan(0)

  await compact(page).focus()
  await page.keyboard.press(tabKey(browserName))
  await expect(tab(page, 'Results')).toBeFocused()
  await page.keyboard.press(`Shift+${tabKey(browserName)}`)
  await expect(compact(page)).toBeFocused()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

  expect(await scrolled(page)).toBe(before)
})

/** Plain fields put on the plan side by the test, so that there are enough of them at any height. */
const addFields = (page: Page) =>
  page.locator('[aria-labelledby="about-you"]').evaluate((list) => {
    for (let number = 1; number <= 30; number++) {
      const field = document.createElement('input')
      field.id = `made-up-${number}`
      field.setAttribute('aria-label', `Made up ${number}`)
      list.append(field)
    }
  })

/** The space between the lowest edge of what stays at the top and the highest edge of the field. */
async function clearance(page: Page, field: Locator) {
  const block = (await page.getByRole('tablist').count()) ? page.getByRole('tablist') : notice(page)
  const top = await box(block)
  return (await box(field)).y - top.y - top.height
}

for (const width of [320, 1280]) {
  test(`never hides a focused field behind what stays on screen, ${width}px wide`, async ({ page, browserName }) => {
    await openPlan(page, width, 700)
    if (width < 1024) await tab(page, 'Plan').click()
    await addFields(page)
    const field = page.locator('#made-up-5')
    const after = page.locator('#made-up-6')

    // Where the field lands depends on the fonts and the window, so one height proves little.
    for (let height = 480; height <= 900; height += 60) {
      await page.setViewportSize({ width, height })
      for (const goToField of [
        // As the update bar's "Go to the change" does.
        () => field.evaluate((element) => element.focus()),
        async () => {
          await after.evaluate((element) => element.focus({ preventScroll: true }))
          await page.keyboard.press(`Shift+${tabKey(browserName)}`)
        },
      ]) {
        // Focusing what already has focus would move nothing.
        await field.evaluate((element) => element.blur())
        // Puts the field just above the visible area, where the block at the top would cover it.
        await field.evaluate((element) => {
          element.scrollIntoView({ block: 'end' })
          window.scrollBy(0, window.innerHeight - 40)
        })

        await goToField()

        await expect(field).toBeFocused()
        await expect(field).toBeInViewport({ ratio: 1 })
        // Room for the outline.
        await expect.poll(() => clearance(page, field), `${height}px high`).toBeGreaterThanOrEqual(4)
      }
    }
  })
}

test('shows the results error in place of every result, and keeps the plan side', async ({ page }) => {
  await open(page, 393, 700)
  // A trillion dollars growing for 79 years passes the largest number that can be exact.
  await answer(page, { ...ANSWERS, birthYear: '2011', investments: '1,000,000,000,000' })
  await submit(page)

  await expect(page.getByRole('alert')).toHaveText(TOO_LARGE)
  await expect(page.getByText(/Before tax/)).toHaveCount(0)

  await tab(page, 'Plan').click()
  await expect(aboutYou(page)).toBeVisible()
})

for (const width of [320, 1280]) {
  test(`keeps the label of a focused field in view too, ${width}px wide`, async ({ page, browserName }) => {
    await openPlan(page, width, 700)
    if (width < 1024) await tab(page, 'Plan').click()
    const block = width < 1024 ? page.getByRole('tablist') : notice(page)

    for (let height = 480; height <= 900; height += 140) {
      await page.setViewportSize({ width, height })
      // Right after a resize, WebKit can still let the page scroll as far as at the old height.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      // Each field with the one after it, to come to it backwards.
      for (const [id, after] of [
        ['birthYear', 'retirementAge'],
        ['inflation', 'salaryGrowth'],
        ['investmentFee', 'endAge'],
      ] as const) {
        const field = page.locator(`#${id}`)
        const label = page.locator(`label[for="${id}"]`)
        for (const goToField of [
          () => field.evaluate((element) => element.focus()),
          async () => {
            await page.locator(`#${after}`).evaluate((element) => element.focus({ preventScroll: true }))
            await page.keyboard.press(`Shift+${tabKey(browserName)}`)
          },
        ]) {
          await field.evaluate((element) => element.blur())
          // Puts the field just above the visible area, where the block at the top would cover it.
          await field.evaluate((element) => {
            element.scrollIntoView({ block: 'end' })
            window.scrollBy(0, window.innerHeight - 40)
            // The wide plan side also scrolls on its own, and would cut off what is above its top edge.
            const side = element.closest('[data-slot="tabs-content"]')!
            if (side.scrollHeight > side.clientHeight) {
              side.scrollTop += element.getBoundingClientRect().bottom - side.getBoundingClientRect().top
            }
          })
          await goToField()

          await expect(field).toBeFocused()
          await expect
            .poll(async () => {
              const above = await box(block)
              return (await box(label)).y - above.y - above.height
            })
            .toBeGreaterThanOrEqual(0)
          await expect(label).toBeInViewport({ ratio: 1 })
        }
      }
    }
  })
}
