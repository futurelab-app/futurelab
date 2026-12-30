import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const FRAMED = "FutureLab doesn't run inside another page."
const LIGHT = 'rgb(250, 249, 251)'
const DARK = 'rgb(20, 18, 24)'

const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
const setStyleAttribute = (page: Page) => page.evaluate(() => document.body.setAttribute('style', 'color: red'))

test('shows the wordmark and a notice that cannot be dismissed', async ({ page }) => {
  await page.goto('./')

  await expect(page.getByRole('heading', { level: 1, name: 'FutureLab' })).toBeVisible()
  const notice = page.getByText('Not ready for real data. Use made-up numbers.')
  await expect(notice).toBeVisible()
  // Settings and the starter form's two buttons are the only ones, so nothing can dismiss the notice.
  await expect(page.getByRole('button')).toHaveText(['Settings', 'Show my projection', 'Restore a backup file'])
})

test('puts the security policy first in the head', async ({ page }) => {
  await page.goto('./')

  const first = page.locator('head > :first-child')
  await expect(first).toHaveAttribute('http-equiv', 'Content-Security-Policy')
  await expect(first).toHaveAttribute('content', /default-src 'none'; script-src 'self'; style-src 'self'/)
})

test('fits a 320px screen with the whole notice on two lines', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('./')
  await page.evaluate(() => document.fonts.ready)

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  const notice = await page.locator('p', { hasText: 'Not ready for real data.' }).evaluate((element) => ({
    lines: Math.round(element.clientHeight / parseFloat(getComputedStyle(element).lineHeight)),
    cutOff: element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 1,
  }))
  expect(notice).toEqual({ lines: 2, cutOff: false })
})

test('follows the system light and dark settings', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('./')
  expect(await background(page)).toBe(DARK)
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#141218')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => background(page)).toBe(LIGHT)
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FAF9FB')
})

test('applies a stored theme choice over the system setting', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('futurelab.theme', 'dark'))
  await page.reload()

  expect(await background(page)).toBe(DARK)
})

test('follows the system setting when storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new Error('blocked')
    }
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('./')

  expect(await background(page)).toBe(DARK)
})

test('shows only one sentence inside a frame', async ({ page, context }) => {
  await context.route('**/framing-page', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><iframe src="./" width="320"></iframe>' }),
  )
  await page.goto('./framing-page')

  const root = page.frameLocator('iframe').locator('#root')
  await expect(root).toHaveText(FRAMED)
  await expect(root.locator('*')).toHaveCount(1)
})

test('catches a blocked style attribute, in a second tab and after a reload', async ({ context, page, guard }) => {
  await page.goto('./')
  const second = await context.newPage()
  await second.goto('./')
  await second.reload()

  await setStyleAttribute(second)
  await guard.expectAndClear('violation: style-src')
  expect(await second.evaluate(() => getComputedStyle(document.body).color)).not.toBe('rgb(255, 0, 0)')
})

test('records a request to a sibling path on the same host', async ({ context, page, guard }) => {
  await context.route('**/another-project/**', (route) => route.fulfill({ body: 'ok' }))
  await page.goto('./')

  await page.evaluate(() => fetch('/another-project/data.json').then((response) => response.text()))
  await guard.expectAndClear('/another-project/data.json')
})

test('records a page error about a value that is not finite, when the app raised it', async ({ page, guard }) => {
  await page.goto('./')

  await page.evaluate(() => void setTimeout(() => document.elementsFromPoint(NaN, NaN)))
  await guard.expectAndClear('non-finite')
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('says that JavaScript is needed', async ({ page }) => {
    await page.goto('./')

    // Text locators skip noscript, so read the element and check that it takes up space.
    const notice = await page.locator('noscript').evaluate((element) => ({
      text: element.textContent,
      shown: element.getClientRects().length > 0,
    }))
    expect(notice).toEqual({ text: 'FutureLab needs JavaScript to run.', shown: true })
  })
})
