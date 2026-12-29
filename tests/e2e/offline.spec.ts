import type { Page } from '@playwright/test'
import { readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, test as base } from './fixtures'
import { startStaticServer, type StaticServer } from './staticServer'

const SENTENCE = 'Money runs short in December 2028 (age 68), $313,000 in total.'
const NEIGHBOUR_FILE = '/other-app/data.json'

const test = base.extend<{ server: StaticServer }>({
  // Playwright reads fixture dependencies from this pattern, even when there are none.
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, provide) => {
    const server = await startStaticServer('dist')
    await provide(server)
    await server.stop()
  },
  baseURL: async ({ server }, provide) => provide(server.url),
})

async function createStarterPlan(page: Page) {
  await page.getByLabel('Birth month').selectOption({ label: 'January' })
  await page.getByLabel('Birth year').fill('1960')
  await page.getByLabel('Retirement age').fill('67')
  await page.getByLabel('Cash balance').fill('24,000')
  await page.getByLabel('Investment balance').fill('0')
  await page.getByLabel('Yearly income before tax').fill('0')
  await page.getByLabel('Yearly spending').fill('12,000')
  await page.getByRole('button', { name: 'Show my projection' }).click()
  await expect(page.getByText(SENTENCE, { exact: true })).toBeVisible()
}

const cachedAddresses = (page: Page) =>
  page.evaluate(async () =>
    Promise.all(
      (await caches.keys()).map(async (name) => ({
        name,
        urls: (await (await caches.open(name)).keys()).map((request) => request.url),
      })),
    ),
  )

/** The built files the offline copy must hold: all of them except the worker and its runtime. */
const builtFiles = (directory: string) =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .map((name) => join(directory, name))
    .filter((file) => statSync(file).isFile())
    .map((file) => relative(directory, file).split(sep).join('/'))
    .filter((name) => /\.(js|css|html|svg|png|woff2|webmanifest)$/.test(name))
    .filter((name) => !/^(sw|workbox-[^/]+)\.js$/.test(name))

test('after one visit the app and its saved plan open with the server stopped', async ({ page, context, server }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00'))

  // Another project on the same host has its own offline copy before this app arrives.
  // Its tab stays open: the test profile's WebKit empties a cache that no page is holding.
  const neighbourTab = await context.newPage()
  await neighbourTab.goto('./theme.js')
  const neighbour = await neighbourTab.evaluate(async (file) => {
    const name = `other-app-precache-v2-${new URL('/other-app/', location.href).href}`
    await (await caches.open(name)).put(file, new Response('kept'))
    return name
  }, NEIGHBOUR_FILE)

  await page.goto('./')
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  expect(scope).toBe(server.url)
  await createStarterPlan(page)

  const all = await cachedAddresses(page)
  expect(all.find((cache) => cache.name === neighbour)?.urls).toEqual([new URL(NEIGHBOUR_FILE, server.url).href])

  const own = all.filter((cache) => cache.name !== neighbour)
  expect(own.map((cache) => cache.name)).toEqual([expect.stringMatching(/^futurelab-/)])
  const paths = own.flatMap((cache) => cache.urls).map((url) => new URL(url).pathname)
  expect(paths.filter((path) => !path.startsWith('/futurelab/'))).toEqual([])
  expect(paths.sort()).toEqual(
    builtFiles('dist')
      .map((name) => `/futurelab/${name}`)
      .sort(),
  )

  await page.close()
  await server.stop()
  await expect(fetch(server.url)).rejects.toThrow()

  for (const address of ['./', './?from=shortcut', './#/anything']) {
    const tab = await context.newPage()
    await tab.goto(address)
    await expect(tab.getByText(SENTENCE, { exact: true })).toBeVisible()
    await tab.close()
  }
})

test('can be installed under its own path, with its name and icons', async ({ page, server }) => {
  await page.goto('./')

  const href = await page.locator('link[rel="manifest"]').evaluate((link: HTMLLinkElement) => link.href)
  const manifest = await page.evaluate((url) => fetch(url).then((response) => response.json()), href)

  // As browsers read it: scope and start_url against the manifest, id against the start address's origin.
  const startUrl = new URL(manifest.start_url, href)
  const id = manifest.id === undefined ? startUrl : new URL(manifest.id, startUrl.origin)
  expect([new URL(manifest.scope, href).href, startUrl.href, id.href]).toEqual([server.url, server.url, server.url])

  expect(manifest).toMatchObject({
    name: 'FutureLab',
    short_name: 'FutureLab',
    display: 'standalone',
    background_color: '#FAF9FB',
    theme_color: '#FAF9FB',
  })

  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  const tabIcon = await page.locator('link[rel="icon"]').getAttribute('href')
  const icons = [
    ...manifest.icons.map((icon: { src: string; sizes: string; purpose?: string }) => ({
      url: new URL(icon.src, href).href,
      sizes: icon.sizes,
      purpose: icon.purpose ?? 'any',
    })),
    { url: new URL(touchIcon!, server.url).href, sizes: '180x180', purpose: 'touch' },
    { url: new URL(tabIcon!, server.url).href, sizes: '192x192', purpose: 'tab' },
  ]
  expect(icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual([
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
    '180x180 touch',
    '192x192 tab',
  ])
  for (const { url, sizes } of icons) {
    expect(url.startsWith(server.url)).toBe(true)
    const drawn = await page.evaluate(async (source) => {
      const image = new Image()
      image.src = source
      await image.decode()
      return `${image.naturalWidth}x${image.naturalHeight}`
    }, url)
    expect(drawn).toBe(sizes)
  }
})
