import type { BrowserContext, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createStarterPlan as starterPlan } from '../../src/domain/plan'
import { expect, test as base } from './fixtures'
import { startStaticServer, type StaticServer } from './staticServer'

const OLD = 'e2e-a'
const NEW = 'e2e-b'

const READY = 'A new version of FutureLab is ready.'
const UPDATING = 'Updating…'
const DRAFT = 'Save or discard your changes before updating.'
const ELSEWHERE = 'Another FutureLab tab has unsaved changes. Save them there first.'
const FAILED = "The update didn't finish. Your data is safe to keep using in this version."
// Born January 1960, retiring at 67, with $24,000 in cash and $12,000 of yearly spending.
const RESULT = 'Money runs short in December 2028 (age 68), $313,000 in total.'

type Builds = { old: string; new: string }

const test = base.extend<{ server: StaticServer }, { builds: Builds }>({
  // Two real builds that differ only in their version. Each worker has its own folder.
  builds: [
    // Playwright reads fixture dependencies from this pattern, even when there are none.
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide, { project, parallelIndex }) => {
      const root = resolve('node_modules/.cache/futurelab-e2e', `${project.name}-${parallelIndex}`)
      const build = (version: string) => {
        const directory = join(root, version)
        // Vite refuses a second build of one project at a time. Here each writes its own folder.
        const vite = ['node_modules/vite/bin/vite.js', 'build', '--outDir', directory, '--emptyOutDir', '--bypass-lock']
        execFileSync(process.execPath, vite, { env: { ...process.env, VITE_APP_VERSION: version }, stdio: 'pipe' })
        return directory
      }
      await provide({ old: build(OLD), new: build(NEW) })
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  server: async ({ builds }, provide) => {
    const server = await startStaticServer(builds.old)
    await provide(server)
    await server.stop()
  },
  baseURL: async ({ server }, provide) => provide(server.url),
})

const bar = (page: Page) => page.getByRole('region', { name: 'App update' })
const button = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true })
const sentence = (page: Page, text: string) => page.getByText(text, { exact: true })

const expectVersion = (page: Page, version: string) =>
  expect(page.locator('html')).toHaveAttribute('data-app-version', version)

const controlled = (page: Page) => page.evaluate(() => !!navigator.serviceWorker.controller)

/** A tab on a first visit: the worker is installed, but does not control the page. */
async function firstVisit(page: Page) {
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null))
  await expectVersion(page, OLD)
  expect(await controlled(page)).toBe(false)
}

/** A later tab or a reload, which the installed worker controls. */
async function returningVisit(page: Page) {
  await page.goto('./')
  await expectVersion(page, OLD)
  await expect.poll(() => controlled(page)).toBe(true)
}

/** A first visit followed by a reload, so that a new worker has to wait for this tab. */
async function secondVisit(page: Page) {
  await firstVisit(page)
  await returningVisit(page)
}

/** Resolves once the new worker is in charge and none is left waiting. */
const expectTakenOver = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration()
        return [registration?.waiting?.state ?? 'none waiting', registration?.active?.state]
      }),
    )
    .toEqual(['none waiting', 'activated'])

/** Publishes the second build, then does what returning to the tab does. */
async function release(page: Page, server: StaticServer, builds: Builds) {
  server.serve(builds.new)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

async function createStarterPlan(page: Page) {
  await page.getByLabel('Birth month').selectOption({ label: 'January' })
  await page.getByLabel('Birth year').fill('1960')
  await page.getByLabel('Retirement age').fill('67')
  await page.getByLabel('Cash balance').fill('24,000')
  await page.getByLabel('Investment balance').fill('0')
  await page.getByLabel('Yearly income before tax').fill('0')
  await page.getByLabel('Yearly spending').fill('12,000')
  await page.getByRole('button', { name: 'Show my projection' }).click()
  await expect(sentence(page, RESULT)).toBeVisible()
}

/** Every stored record as text, so that any change at all shows. */
const storedRecords = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('futurelab')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const all = request.result.transaction('plans').objectStore('plans').getAll()
          all.onsuccess = () => {
            request.result.close()
            resolve(JSON.stringify(all.result))
          }
        }
      }),
  )

/**
 * Stores the same plan behind the app's back, so that a tab already showing the starter form keeps it.
 * That gives a saved plan and typed text at once, which no screen offers yet.
 */
async function storePlan(page: Page) {
  let count = 0
  const plan = starterPlan(
    {
      birthMonth: '1960-01',
      retirementAge: 67,
      cashCents: 2_400_000,
      investmentCents: 0,
      yearlyIncomeCents: 0,
      yearlySpendingCents: 1_200_000,
    },
    '2027-01',
    () => `id-${++count}`,
  )
  await page.evaluate(
    (record) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('futurelab')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const transaction = request.result.transaction('plans', 'readwrite')
          transaction.objectStore('plans').put(record)
          transaction.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
    plan,
  )
  return storedRecords(page)
}

const spending = (page: Page) => page.getByLabel('Yearly spending')

/** How many times the tab has asked for the page from now on. */
function countNavigations(page: Page) {
  const seen = { count: 0 }
  page.on('request', (request) => {
    if (request.isNavigationRequest()) seen.count++
  })
  return seen
}

async function tabs(context: BrowserContext, first: Page) {
  await firstVisit(first)
  const second = await context.newPage()
  const third = await context.newPage()
  await returningVisit(second)
  await returningVisit(third)
  return [first, second, third] as const
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
})

test('the test server hands out the second build once it is swapped', async ({ server, builds }) => {
  const worker = () => fetch(`${server.url}sw.js`).then((response) => response.text())
  const built = (directory: string) => readFileSync(join(directory, 'sw.js'), 'utf8')
  expect(built(builds.old)).not.toBe(built(builds.new))

  expect(await worker()).toBe(built(builds.old))
  server.serve(builds.new)
  expect(await worker()).toBe(built(builds.new))
})

test('a first-visit tab moves to the new version when asked, and the plan is unchanged', async ({
  page,
  server,
  builds,
}) => {
  await firstVisit(page)
  await createStarterPlan(page)
  const before = await storedRecords(page)

  await release(page, server, builds)

  await expect(sentence(page, READY)).toBeVisible()
  await expect(button(page, 'Later')).toBeVisible()
  // No tab is under the old worker's control, so the new one takes over at once. The page still waits to be asked.
  await expectTakenOver(page)
  await expectVersion(page, OLD)
  // The bar never takes focus.
  expect(await page.evaluate(() => !!document.activeElement?.closest('section'))).toBe(false)

  await button(page, 'Update now').click()

  await expectVersion(page, NEW)
  await expect(sentence(page, RESULT)).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(await storedRecords(page)).toBe(before)
})

test('updating in one tab moves the others to the new version, each with one reload', async ({
  context,
  page,
  server,
  builds,
}) => {
  const [first, second, third] = await tabs(context, page)
  await createStarterPlan(second)
  const before = await storedRecords(second)
  await release(second, server, builds)
  for (const tab of [first, second, third]) await expect(sentence(tab, READY)).toBeVisible()
  const navigations = [first, second, third].map(countNavigations)

  await button(second, 'Update now').click()

  for (const tab of [first, second, third]) {
    await expectVersion(tab, NEW)
    await expect(sentence(tab, RESULT)).toBeVisible()
    await expect(bar(tab)).toHaveCount(0)
  }
  expect(navigations.map((seen) => seen.count)).toEqual([1, 1, 1])
  expect(await storedRecords(second)).toBe(before)
})

test('a first-visit tab stays put when closing the other tab lets the new version take over', async ({
  context,
  page,
  server,
  builds,
}) => {
  await firstVisit(page)
  const other = await context.newPage()
  await returningVisit(other)
  await release(page, server, builds)
  await expect(sentence(page, READY)).toBeVisible()

  await other.close()

  await expectTakenOver(page)
  await expect(sentence(page, READY)).toBeVisible()
  await expectVersion(page, OLD)
  await button(page, 'Update now').click()
  await expectVersion(page, NEW)
})

test('"Later" hides the bar for this visit, and a plain reload keeps the old version', async ({
  page,
  server,
  builds,
}) => {
  await secondVisit(page)
  await release(page, server, builds)

  await button(page, 'Later').click()

  await expect(bar(page)).toHaveCount(0)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.clock.fastForward('02:00')
  await expect(bar(page)).toHaveCount(0)

  await page.reload()

  // A reload starts a new visit, so the waiting version is offered again.
  await expect(sentence(page, READY)).toBeVisible()
  await expectVersion(page, OLD)
})

test('two presses at once cause one reload', async ({ page, server, builds }) => {
  await secondVisit(page)
  await release(page, server, builds)
  await expect(button(page, 'Update now')).toBeVisible()
  const navigations = countNavigations(page)

  await button(page, 'Update now').evaluate((element: HTMLButtonElement) => {
    element.click()
    element.click()
  })

  await expectVersion(page, NEW)
  await expect(page.getByLabel('Birth month')).toBeVisible()
  expect(navigations.count).toBe(1)
})

test('says when the update does not finish, keeps working, and can try again', async ({ page, server, builds }) => {
  await secondVisit(page)
  await createStarterPlan(page)
  await release(page, server, builds)
  await expect(button(page, 'Update now')).toBeVisible()
  // The new worker never hears the request to take over.
  await page.evaluate(() => {
    const send = ServiceWorker.prototype.postMessage
    ServiceWorker.prototype.postMessage = () => {}
    Object.assign(window, { restoreMessages: () => (ServiceWorker.prototype.postMessage = send) })
  })

  await button(page, 'Update now').click()

  await expect(sentence(page, UPDATING)).toBeVisible()
  await expect(button(page, 'Update now')).toBeDisabled()
  await expect(button(page, 'Later')).toBeDisabled()

  await page.clock.fastForward(10_000)

  await expect(sentence(page, FAILED)).toBeVisible()
  await expect(sentence(page, RESULT)).toBeVisible()
  await expectVersion(page, OLD)

  await page.evaluate(() => (window as unknown as { restoreMessages(): void }).restoreMessages())
  await button(page, 'Try again').click()

  await expectVersion(page, NEW)
  await expect(sentence(page, RESULT)).toBeVisible()
})

test('on a narrow screen the buttons sit below the text, and the bar covers nothing', async ({
  page,
  server,
  builds,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await firstVisit(page)
  await release(page, server, builds)

  const text = await sentence(page, READY).boundingBox()
  const update = await button(page, 'Update now').boundingBox()
  expect(update!.y).toBeGreaterThanOrEqual(text!.y + text!.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const last = await page.getByRole('button', { name: 'Show my projection' }).boundingBox()
  const top = (await bar(page).boundingBox())!.y
  expect(last!.y + last!.height).toBeLessThanOrEqual(top)
})

test('a filled starter form holds the update back, and "Go to the change" returns to it', async ({
  page,
  server,
  builds,
}) => {
  await secondVisit(page)
  await release(page, server, builds)
  await expect(sentence(page, READY)).toBeVisible()

  await spending(page).fill('12,000')

  await expect(sentence(page, DRAFT)).toBeVisible()
  await expect(button(page, 'Later')).toBeVisible()
  await expect(button(page, 'Update now')).toHaveCount(0)

  // Where the field lands depends on the fonts and the window, so one height proves little.
  for (let height = 480; height <= 900; height += 60) {
    await page.setViewportSize({ width: 320, height })
    for (const goToField of [
      () => button(page, 'Go to the change').click(),
      async () => {
        await page.getByLabel('Yearly income before tax').evaluate((field) => field.focus({ preventScroll: true }))
        await page.keyboard.press('Tab')
      },
    ]) {
      await spending(page).blur()
      await page.evaluate(() => window.scrollTo(0, 0))
      await goToField()

      await expect(spending(page)).toBeFocused()
      await expect(spending(page)).toBeInViewport({ ratio: 1 })
      await expect
        .poll(async () => {
          const field = (await spending(page).boundingBox())!
          return (await bar(page).boundingBox())!.y - field.y - field.height
        })
        .toBeGreaterThanOrEqual(0)
    }
  }
  await expect(spending(page)).toHaveValue('12,000')
  await expectVersion(page, OLD)

  // Emptying the form ends the draft, and this tab's own draft is never taken for another tab's.
  await spending(page).fill('')
  await button(page, 'Update now').click()
  await expectVersion(page, NEW)
})

test('a draft in another tab holds the update back until that tab closes', async ({
  context,
  page,
  server,
  builds,
}) => {
  await secondVisit(page)
  await spending(page).fill('12,345')
  const other = await context.newPage()
  await returningVisit(other)
  const before = await storePlan(other)
  await other.reload()
  await release(other, server, builds)

  await button(other, 'Update now').click()

  await expect(sentence(other, ELSEWHERE)).toBeVisible()
  await expect(button(other, 'Update now')).toHaveCount(0)
  await button(other, 'Check again').click()
  await expect(sentence(other, ELSEWHERE)).toBeVisible()
  await expectVersion(other, OLD)

  await expectVersion(page, OLD)
  await expect(spending(page)).toHaveValue('12,345')
  expect(await storedRecords(other)).toBe(before)

  await page.close()
  await button(other, 'Check again').click()

  await expectVersion(other, NEW)
  await expect(sentence(other, RESULT)).toBeVisible()
  expect(await storedRecords(other)).toBe(before)
})

for (const { title, visit } of [
  { title: 'a first-visit tab', visit: firstVisit },
  { title: 'a returning tab', visit: secondVisit },
]) {
  test(`${title} with a draft keeps its page when another tab updates by another route`, async ({
    context,
    page,
    server,
    builds,
  }) => {
    await visit(page)
    await spending(page).fill('12,345')
    const other = await context.newPage()
    await returningVisit(other)
    const before = await storePlan(other)
    await release(page, server, builds)
    await expect(sentence(page, DRAFT)).toBeVisible()
    await expect(sentence(other, READY)).toBeVisible()
    const navigations = countNavigations(page)

    // Not through the bar, so no draft is checked before the new worker takes over.
    await other.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())!.waiting!.postMessage({ type: 'SKIP_WAITING' }),
    )

    await expectVersion(other, NEW)
    await expectTakenOver(page)
    await expect(sentence(page, DRAFT)).toBeVisible()
    await expect(spending(page)).toHaveValue('12,345')
    await expectVersion(page, OLD)
    expect(navigations.count).toBe(0)

    await spending(page).fill('')
    await expect(sentence(page, READY)).toBeVisible()
    await button(page, 'Update now').click()

    await expectVersion(page, NEW)
    await expect(sentence(page, RESULT)).toBeVisible()
    expect(await storedRecords(page)).toBe(before)
  })
}
