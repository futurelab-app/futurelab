import { expect, type Page } from '@playwright/test'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'

const BASE = '/futurelab/'
const HOST = '127.0.0.1'
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

export type StaticServer = {
  url: string
  serve(directory: string): void
  stop(): Promise<void>
  start(): Promise<void>
}

async function fileAt(root: string, path: string): Promise<string | null> {
  try {
    const file = join(root, decodeURIComponent(path) || 'index.html')
    if (!file.startsWith(root + sep)) return null
    return (await stat(file)).isFile() ? file : null
  } catch {
    return null
  }
}

export async function startStaticServer(directory: string): Promise<StaticServer> {
  let root = resolve(directory)

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const { pathname, search } = new URL(`http://${HOST}${request.url}`)
    if (pathname === BASE.slice(0, -1)) {
      response.writeHead(301, { Location: BASE + search }).end()
      return
    }
    const file = pathname.startsWith(BASE) ? await fileAt(root, pathname.slice(BASE.length)) : null
    if (!file) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'max-age=600',
    })
    createReadStream(file).pipe(response)
  }

  const server = createServer((request, response) => void answer(request, response))
  const listen = (port: number) =>
    new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(port, HOST, () => {
        server.off('error', fail)
        done()
      })
    })

  await listen(0)
  const { port } = server.address() as AddressInfo

  return {
    url: `http://${HOST}:${port}${BASE}`,
    serve(next) {
      root = resolve(next)
    },
    stop: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      }),
    start: () => listen(port),
  }
}

/**
 * Publishes a new version, then does what returning to the tab does, until the browser has found it.
 * A check the browser itself began when the page loaded can still answer with the old version.
 */
export async function findNewVersion(page: Page, publish: () => void) {
  const registration = await page.evaluateHandle(async () => (await navigator.serviceWorker.getRegistration())!)
  const old = await registration.evaluateHandle(({ active }) => active)
  publish()
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const found = () =>
      registration.evaluate((now, before) => !!now.installing || !!now.waiting || now.active !== before, old)
    await expect.poll(found, { timeout: 2000 }).toBe(true)
  }).toPass()
}
