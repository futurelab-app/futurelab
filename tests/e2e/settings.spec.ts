import type { Locator, Page, TestInfo } from '@playwright/test'
import { appendFileSync, cpSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { otherTab, storedRecords } from './database'
import { expect, test } from './fixtures'
import { DATA_FACTS } from '../../src/shared/dataFacts'
import { answer, ANSWERS, createPlan } from './starter'
import { findNewVersion, startStaticServer, type StaticServer } from './staticServer'

declare global {
  interface Window {
    installAsked?: boolean
    sameDocument?: boolean
    refuseDeletion?: boolean
    holding?: IDBDatabase
  }
}

const LIGHT = 'rgb(250, 249, 251)'
const DARK = 'rgb(20, 18, 24)'
const KEPT = "Your browser agreed to keep FutureLab's data."
const NOT_PROMISED = 'Your browser may delete this data if space runs low or the app goes unused.'
const IPHONE_STEPS =
  'In Safari on iPhone: Share, then Add to Home Screen. The installed app keeps its own data, separate from the browser tab.'
const MENU_STEPS = "Use your browser's menu to install."
const OFFLINE_READY = 'Ready to use offline.'
const DELETED = 'All FutureLab data was deleted.'
const WAITING = 'Close other FutureLab tabs to finish deleting.'
const FAILED = "Your data couldn't be deleted. Try again."

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const settingsButton = (page: Page) => button(page, 'Settings')
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const section = (page: Page, name: string) => settings(page).getByRole('region', { name, exact: true })
const sentence = (page: Page, text: string) => settings(page).getByText(text, { exact: true })
const theme = (page: Page, name: string) => section(page, 'Theme').getByRole('button', { name, exact: true })
const toasts = (page: Page) => page.locator('[data-slot="toast"]')
const toast = (page: Page, text: string) => toasts(page).filter({ hasText: text })
const ownKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('futurelab.')))

/** Whether the first ends above where the second begins. */
async function above(first: Locator, second: Locator) {
  const [upper, lower] = [await first.boundingBox(), await second.boundingBox()]
  return !!upper && !!lower && upper.y + upper.height <= lower.y
}

const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function openSettings(page: Page) {
  await settingsButton(page).click()
  await expect(settings(page)).toBeVisible()
  // It grows into place, so measuring waits for the end of that.
  await settings(page).evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  )
}

async function open(page: Page) {
  await page.goto('./')
  await expect(page.getByLabel('Birth month')).toBeVisible()
}

test('applies each theme at once, keeps it, and follows the system only when asked to', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await open(page)
  await openSettings(page)
  await expect(theme(page, 'System default')).toHaveAttribute('aria-pressed', 'true')

  await theme(page, 'Dark').click()
  await expect(theme(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
  expect(await background(page)).toBe(DARK)
  // One segment is always selected.
  await theme(page, 'Dark').click()
  await expect(theme(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')

  await page.reload()
  expect(await background(page)).toBe(DARK)
  await openSettings(page)
  await expect(theme(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')

  await theme(page, 'Light').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  expect(await background(page)).toBe(LIGHT)

  await openSettings(page)
  await theme(page, 'System default').click()
  expect(await background(page)).toBe(DARK)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => background(page)).toBe(LIGHT)
  await page.reload()
  await openSettings(page)
  await expect(theme(page, 'System default')).toHaveAttribute('aria-pressed', 'true')
})

test.describe('before the app runs', () => {
  // The worker would answer for the file this test replaces.
  test.use({ serviceWorkers: 'block' })

  test('a dark choice is already applied under a light system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('./theme.js')
    await page.evaluate(() => localStorage.setItem('futurelab.theme', 'dark'))
    await page.route('**/assets/index-*.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))

    await page.goto('./')

    await expect(page.locator('#root')).toBeEmpty()
    expect(await background(page)).toBe(DARK)
    // It runs while the head is read, before there is anything to draw.
    const script = page.locator('head script[src$="theme.js"]')
    await expect(script).not.toHaveAttribute('defer')
    await expect(script).not.toHaveAttribute('async')
    await expect(script).not.toHaveAttribute('type')
  })
})

test('shows written steps when the browser offers no install button', async ({ page }, info: TestInfo) => {
  await open(page)
  await openSettings(page)

  const [shown, other] = info.project.name === 'phone' ? [IPHONE_STEPS, MENU_STEPS] : [MENU_STEPS, IPHONE_STEPS]
  await expect(sentence(page, shown)).toBeVisible()
  await expect(sentence(page, other)).toHaveCount(0)
  await expect(button(page, 'Install FutureLab')).toHaveCount(0)
  await expect(sentence(page, OFFLINE_READY)).toBeVisible()
})

/** What a browser does when it offers to install the app. */
const offerInstall = (page: Page) =>
  page.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true })
    Object.assign(offer, { prompt: async () => void (window.installAsked = true) })
    window.dispatchEvent(offer)
    return offer.defaultPrevented
  })

test('offers to install when the browser does, and says so once installed', async ({ page }) => {
  await open(page)
  // Offered before anyone opened Settings.
  expect(await offerInstall(page)).toBe(true)
  await openSettings(page)

  await button(page, 'Install FutureLab').click()

  expect(await page.evaluate(() => window.installAsked)).toBe(true)
  // An offer can be used only once.
  await expect(button(page, 'Install FutureLab')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))
  await expect(sentence(page, 'Installed')).toBeVisible()
})

test('says "Installed" when running as an app', async ({ page }) => {
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = (query) => {
      const result = match(query)
      return query === '(display-mode: standalone)' ? Object.defineProperty(result, 'matches', { value: true }) : result
    }
  })
  await open(page)
  await openSettings(page)

  await expect(sentence(page, 'Installed')).toBeVisible()
  await expect(button(page, 'Install FutureLab')).toHaveCount(0)
})

for (const { answer, kept, line, other } of [
  { answer: 'agreed', kept: true, line: KEPT, other: NOT_PROMISED },
  { answer: 'promised nothing', kept: false, line: NOT_PROMISED, other: KEPT },
]) {
  test(`says that the browser ${answer}, and that the data stays on this device`, async ({ page }) => {
    await page.addInitScript((value) => {
      StorageManager.prototype.persisted = async () => value
    }, kept)
    await open(page)
    await openSettings(page)

    await expect(sentence(page, line)).toBeVisible()
    await expect(sentence(page, other)).toHaveCount(0)
    await expect(section(page, 'Storage').getByRole('heading', { level: 4 })).toHaveText(
      'Your data stays on this device',
    )
    await expect(section(page, 'Storage').getByRole('listitem')).toHaveText([...DATA_FACTS])
    await expect(section(page, 'Storage')).not.toContainText(/permanent|safe|backed up/i)
  })
}

test('shows a placeholder while the storage answer is unknown', async ({ page }) => {
  await page.addInitScript(() => {
    StorageManager.prototype.persisted = () => new Promise<boolean>(() => {})
  })
  await open(page)
  await openSettings(page)

  await expect(section(page, 'Storage').locator('[data-slot="skeleton"]')).toBeVisible()
  await expect(sentence(page, KEPT)).toHaveCount(0)
  await expect(sentence(page, NOT_PROMISED)).toHaveCount(0)
})

test('opens while storage is still opening, with placeholders for the storage rows', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest
  })
  await page.goto('./')

  await openSettings(page)

  await expect(section(page, 'Storage').locator('[data-slot="skeleton"]')).toBeVisible()
  await expect(theme(page, 'Dark')).toBeEnabled()
})

test('offers only theme and version when storage cannot be opened', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('Refused.', 'SecurityError')
    }
    Storage.prototype.getItem = Storage.prototype.setItem = () => {
      throw new DOMException('Refused.', 'SecurityError')
    }
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: "FutureLab can't open storage" })).toBeVisible()

  await openSettings(page)

  await expect(settings(page).getByRole('heading', { level: 3 })).toHaveText(['Theme', 'App version'])
  await theme(page, 'Dark').click()
  expect(await background(page)).toBe(DARK)
  await expect(theme(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
})

test('shows the sections in order, with the app version', async ({ page }) => {
  await open(page)
  await openSettings(page)

  await expect(settings(page).getByRole('heading', { level: 3 })).toHaveText([
    'Theme',
    'Install',
    'Backup',
    'Earlier versions',
    'Storage',
    'App version',
    'Delete data',
  ])
  const version = await page.locator('html').getAttribute('data-app-version')
  await expect(section(page, 'App version').getByText(version!, { exact: true })).toBeVisible()
  await expect(button(page, 'Update now')).toHaveCount(0)
})

test('keeps focus inside, returns it to the button, and holds the page still', async ({ browserName, page }) => {
  await page.setViewportSize({ width: 390, height: 500 })
  await open(page)
  await settingsButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(settings(page)).toBeVisible()

  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press(tab)
    await expect.poll(() => page.evaluate(() => !!document.activeElement!.closest('[role="dialog"]'))).toBe(true)
  }
  // Scrolling is locked without any element the security policy would block, which the guard checks.
  // The page scrolls on the root or on the body, whichever the browser uses.
  const locked = () =>
    page.evaluate(() =>
      [document.documentElement, document.body].some((element) => getComputedStyle(element).overflowY === 'hidden'),
    )
  await expect.poll(locked).toBe(true)

  await page.keyboard.press('Escape')
  await expect(settings(page)).toHaveCount(0)
  await expect(settingsButton(page)).toBeFocused()
  await expect.poll(locked).toBe(false)

  await settingsButton(page).click()
  await button(page, 'Close').click()
  await expect(settings(page)).toHaveCount(0)
})

test('wraps at 320px with text twice as large, and cuts nothing off', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 })
  await open(page)
  await page.evaluate(() => document.fonts.ready)
  const wordmark = page.getByRole('heading', { level: 1 })
  const top = async (of: typeof wordmark) => (await of.boundingBox())!.y
  expect(await top(settingsButton(page))).toBeLessThan((await top(wordmark)) + 20)

  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))

  expect(await top(settingsButton(page))).toBeGreaterThan((await top(wordmark)) + 20)
  expect(await sideways(page)).toBeLessThanOrEqual(0)

  await openSettings(page)
  const measured = await settings(page).evaluate((element) => ({
    left: element.getBoundingClientRect().left,
    width: element.getBoundingClientRect().width,
    insideScreen: element.getBoundingClientRect().height <= window.innerHeight,
    scrollsInside: element.scrollHeight > element.clientHeight,
    sideways: element.scrollWidth - element.clientWidth,
    cutOff: [...element.querySelectorAll('h2, h3, p, button')].filter(
      (part) => !part.matches('.sr-only') && part.scrollWidth > part.clientWidth + 1,
    ).length,
  }))
  expect(measured).toEqual({ left: 0, width: 320, insideScreen: true, scrollsInside: true, sideways: 0, cutOff: 0 })

  // The last thing in the dialog can be reached.
  const last = section(page, 'Delete data').getByRole('button')
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
})

test('gives the Settings and Close buttons room to touch', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'phone', 'touch screens only')
  await open(page)
  const size = async (name: string) => (await button(page, name).boundingBox())!
  expect((await size('Settings')).height).toBeGreaterThanOrEqual(44)

  await openSettings(page)
  await expect.poll(async () => (await size('Close')).height).toBeGreaterThanOrEqual(44)
  expect((await size('Close')).width).toBeGreaterThanOrEqual(44)
})

test.describe('with a new version waiting', () => {
  type Publish = (first?: () => Promise<void>) => Promise<Locator>

  const served = test.extend<{ server: StaticServer; publish: Publish; postpone: () => Promise<void> }>({
    // Playwright reads fixture dependencies from this pattern, even when there are none.
    // eslint-disable-next-line no-empty-pattern
    server: async ({}, provide, { project, parallelIndex }) => {
      // A copy of the build, so that changing its worker publishes a new version.
      const copy = resolve('node_modules/.cache/futurelab-e2e', `settings-${project.name}-${parallelIndex}`)
      rmSync(copy, { recursive: true, force: true })
      cpSync('dist', join(copy, 'old'), { recursive: true })
      cpSync('dist', join(copy, 'new'), { recursive: true })
      appendFileSync(join(copy, 'new', 'sw.js'), '\n// a newer version\n')
      const server = await startStaticServer(join(copy, 'old'))
      await provide({ ...server, serve: () => server.serve(join(copy, 'new')) })
      await server.stop()
    },
    baseURL: async ({ server }, provide) => provide(server.url),
    publish: async ({ page, server }, provide) => {
      await provide(async (first) => {
        await page.goto('./')
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => null))
        await page.reload()
        await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
        await first?.()
        await findNewVersion(page, () => server.serve('new'))
        const bar = page.getByRole('region', { name: 'App update' })
        await expect(bar).toBeVisible()
        return bar
      })
    },
    postpone: async ({ publish }, provide) => {
      await provide(async () => {
        const bar = await publish()
        await bar.getByRole('button', { name: 'Later' }).click()
        await expect(bar).toHaveCount(0)
      })
    },
  })

  served.beforeEach(async ({ page }) => {
    // The plan's result depends on the month it starts in.
    await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  })

  served('Settings still offers "Update now", which moves to the new version', async ({ page, postpone }) => {
    await postpone()
    await createPlan(page)
    await page.evaluate(() => (window.sameDocument = true))
    await openSettings(page)

    await section(page, 'App version').getByRole('button', { name: 'Update now' }).click()

    await expect.poll(() => page.evaluate(() => window.sameDocument ?? false).catch(() => true)).toBe(false)
    await expect(page.getByRole('heading', { level: 1, name: 'FutureLab' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'App update' })).toHaveCount(0)
  })

  served('"Update now" goes to an unsaved entry instead of reloading over it', async ({ page, postpone }) => {
    await postpone()
    await page.getByLabel('Yearly spending').fill('9,000')
    await openSettings(page)

    await button(page, 'Update now').click()

    await expect(settings(page)).toHaveCount(0)
    const bar = page.getByRole('region', { name: 'App update' })
    await expect(bar).toContainText('Save or discard your changes before updating.')
    await bar.getByRole('button', { name: 'Go to the change' }).click()
    await expect(page.getByLabel('Yearly spending')).toBeFocused()
    await expect(page.getByLabel('Yearly spending')).toHaveValue('9,000')
  })

  served('a backup from a newer version offers the update that is ready', async ({ page, postpone }) => {
    await postpone()
    await page.evaluate(() => (window.sameDocument = true))
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      button(page, 'Restore a backup file').click(),
    ])
    const newer = JSON.stringify({ format: 'futurelab-backup', formatVersion: 2 })
    await chooser.setFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(newer) })

    await page.getByRole('dialog', { name: 'Restore a backup' }).getByRole('button', { name: 'Update now' }).click()

    await expect.poll(() => page.evaluate(() => window.sameDocument ?? false).catch(() => true)).toBe(false)
    await expect(page.getByRole('heading', { level: 1, name: 'FutureLab' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'App update' })).toHaveCount(0)
  })

  served('a toast stays above the update bar', async ({ page, publish }) => {
    const bar = await publish()
    await createPlan(page)

    await deleteFromSettings(page)

    await expect(toast(page, DELETED)).toBeVisible()
    await expect.poll(() => above(toast(page, DELETED), bar)).toBe(true)
  })

  served('the bar does not end up over the field being typed in', async ({ page, publish }) => {
    await page.setViewportSize({ width: 390, height: 500 })
    const field = page.getByLabel('Yearly spending')

    const bar = await publish(async () => {
      await field.focus()
      // At the very bottom of the window, where the bar is about to appear.
      await field.evaluate((input) => input.scrollIntoView({ block: 'end' }))
    })

    await expect(field).toBeFocused()
    await expect.poll(() => above(field, bar)).toBe(true)
  })
})

async function deleteFromSettings(page: Page) {
  await openSettings(page)
  await section(page, 'Delete data').getByRole('button', { name: 'Delete all FutureLab data' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete all data' }).click()
}

test.describe('deleting everything', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
    await page.emulateMedia({ colorScheme: 'light' })
  })

  test('removes the plan and the choices, says so, and goes to the starter form', async ({ page }) => {
    await open(page)
    await openSettings(page)
    await theme(page, 'Dark').click()
    await button(page, 'Close').click()
    await createPlan(page)
    await button(page, 'Future dollars').click()
    expect((await ownKeys(page)).sort()).toEqual([
      'futurelab.backupClock',
      'futurelab.dataExplained',
      'futurelab.dollarMode',
      'futurelab.theme',
    ])

    await deleteFromSettings(page)

    await expect(toast(page, DELETED)).toBeVisible()
    await expect(settings(page)).toHaveCount(0)
    await expect(page.getByLabel('Birth month')).toBeFocused()
    await expect.poll(() => above(page.getByLabel('Birth month'), toast(page, DELETED))).toBe(true)
    expect(await background(page)).toBe(LIGHT)
    expect(await ownKeys(page)).toEqual([])
    expect(await storedRecords(page)).toBe('[]')

    await openSettings(page)
    await expect(theme(page, 'System default')).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Close').click()
    await createPlan(page)
    await expect(button(page, "Today's dollars")).toHaveAttribute('aria-pressed', 'true')
  })

  test('waits for a tab that holds the data, saying nothing until it is done', async ({ context, page }) => {
    await open(page)
    await createPlan(page)
    const holder = await otherTab(context)
    await holder.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const request = indexedDB.open('futurelab')
          request.onsuccess = () => {
            // Kept, because WebKit can collect an unused connection and close it.
            window.holding = request.result
            resolve()
          }
        }),
    )

    await deleteFromSettings(page)

    await expect(sentence(page, WAITING)).toBeVisible()
    await expect(section(page, 'Delete data').getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(button(page, 'Close')).toHaveCount(0)
    await expect(settings(page)).toBeVisible()
    await expect(toast(page, DELETED)).toHaveCount(0)

    await holder.close()

    await expect(toast(page, DELETED)).toBeVisible()
    await expect(settings(page)).toHaveCount(0)
    await expect(page.getByLabel('Birth month')).toBeFocused()
  })

  test('leaves another app tab saying that the data was deleted there', async ({ context, page }) => {
    await open(page)
    await createPlan(page)
    const second = await context.newPage()
    await second.goto('./')
    await expect(second.getByRole('button', { name: 'Settings' })).toBeVisible()
    // The plan's side is behind a tab on a narrow screen.
    await expect(second.getByRole('heading', { level: 2, name: 'About you', includeHidden: true })).toHaveCount(1)

    await deleteFromSettings(page)

    await expect(second.getByRole('heading', { name: 'Your data was deleted in another tab' })).toBeVisible()
    await expect(toast(second, DELETED)).toHaveCount(0)
    await expect(toast(page, DELETED)).toBeVisible()
  })

  test('says in Settings that deleting failed, and changes nothing', async ({ page }) => {
    await page.addInitScript(() => {
      const remove = IDBFactory.prototype.deleteDatabase
      IDBFactory.prototype.deleteDatabase = function (name) {
        if (!window.refuseDeletion) return remove.call(this, name)
        const request = {} as IDBOpenDBRequest
        setTimeout(() => request.onerror?.call(request, new Event('error')))
        return request
      }
    })
    await open(page)
    await openSettings(page)
    await theme(page, 'Dark').click()
    await button(page, 'Close').click()
    await createPlan(page)
    const before = await storedRecords(page)
    await page.evaluate(() => (window.refuseDeletion = true))

    await deleteFromSettings(page)

    await expect(settings(page).getByRole('alert')).toHaveText(FAILED)
    await expect(toast(page, DELETED)).toHaveCount(0)
    expect(await background(page)).toBe(DARK)
    expect(await storedRecords(page)).toBe(before)

    await page.evaluate(() => (window.refuseDeletion = false))
    await section(page, 'Delete data').getByRole('button', { name: 'Delete all FutureLab data' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete all data' }).click()
    await expect(toast(page, DELETED)).toBeVisible()
  })
})

test('says once that it is ready to use offline, and not on the next visit', async ({ context, page }) => {
  await open(page)

  await expect(toast(page, OFFLINE_READY)).toBeVisible()
  await expect(toasts(page)).toHaveCount(1)
  // It goes away by itself.
  await expect(toasts(page)).toHaveCount(0, { timeout: 10_000 })

  await page.reload()
  const next = await context.newPage()
  for (const tab of [page, next]) {
    await open(tab)
    await openSettings(tab)
    await expect(sentence(tab, OFFLINE_READY)).toBeVisible()
    await expect(toasts(tab)).toHaveCount(0)
  }
})

test('keeps a focused field clear of the toast', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 500 })
  await open(page)
  await expect(toast(page, OFFLINE_READY)).toBeVisible()
  const field = page.getByLabel('Yearly spending')

  await field.focus()

  await expect.poll(() => above(field, toast(page, OFFLINE_READY))).toBe(true)
  expect(await sideways(page)).toBeLessThanOrEqual(0)
})

test('keeps a press on a button that the offline message arrives over', async ({ context, page }) => {
  // The message comes with the finished offline copy, so the registration is held back until the button is down.
  await context.addInitScript(() => {
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker)
    const held = new Promise<void>((resolve) => Object.assign(window, { goOffline: resolve }))
    navigator.serviceWorker.register = (...args) => held.then(() => register(...args))
  })
  await page.setViewportSize({ width: 390, height: 660 })
  await page.goto('./')
  await answer(page, ANSWERS)
  const button = page.getByRole('button', { name: 'Show my projection' })
  await button.evaluate((element) => element.scrollIntoView({ block: 'end' }))
  const box = (await button.boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()

  await page.evaluate(() => (window as unknown as { goOffline: () => void }).goOffline())
  // The message lies over the point that is held.
  await expect
    .poll(async () => {
      const over = await toast(page, OFFLINE_READY).boundingBox()
      return !!over && over.y < point.y && point.y < over.y + over.height
    })
    .toBe(true)
  await page.mouse.up()

  await expect(page.getByRole('heading', { name: 'Assumptions', includeHidden: true })).toBeAttached()
})
