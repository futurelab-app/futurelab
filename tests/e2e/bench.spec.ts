import type { Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { openPlan } from './screens'

/** The six times, whatever they are: how fast this machine is says nothing about a phone. */
async function expectTimes(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: 'Timing check' })).toBeVisible()
  await expect(page.getByRole('cell', { name: /^\d+\.\d ms$/ })).toHaveCount(6)
  await expect(page.getByRole('rowheader')).toHaveText([
    'Typical: 3 accounts, 2 items, 2 savings, 1 loan, 1 property, 60 years',
    'Largest: 20 accounts, 50 items, 10 savings, 10 loans, 10 properties, 104 years',
  ])
  await expect(page.getByRole('status')).toHaveText(/^(Pass|Fail): /)
  await expect(page.getByText(/^Engine version \d+$/)).toBeVisible()
}

test('runs under the security policy, shows the six times and stores nothing', async ({ page }) => {
  await page.goto('./bench.html')

  await expectTimes(page)
  await expect(page.locator('head > :first-child')).toHaveAttribute('http-equiv', 'Content-Security-Policy')
  const stored = await page.evaluate(async () => [
    localStorage.length,
    sessionStorage.length,
    (await indexedDB.databases()).length,
  ])
  expect(stored).toEqual([0, 0, 0])
})

test('opens as itself once the offline copy is in charge', async ({ page }) => {
  await page.goto('./')
  await page.evaluate(async () => void (await navigator.serviceWorker.ready))

  const response = await page.goto('./bench.html')

  expect(response!.fromServiceWorker()).toBe(true)
  await expectTimes(page)
})

test('is linked from nowhere in the app', async ({ page }) => {
  await openPlan(page)

  await expect(page.locator('[href*="bench"], [src*="bench"]')).toHaveCount(0)
  const scripts = readdirSync('dist/assets').filter((name) => name.endsWith('.js') && !name.startsWith('bench'))
  const naming = scripts.filter((name) => readFileSync(join('dist/assets', name), 'utf8').includes('bench.html'))
  expect(naming).toEqual([])
})
