// Redraws public/icons with the browser Playwright installs: node scripts/make-icons.mjs
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const svg = (scale, radius) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88" width="100%" height="100%">
  <rect width="88" height="88" rx="${radius}" fill="#B2ABBF"/>
  <g transform="translate(44 44) scale(${scale}) translate(-44 -44)">
    <path d="M14 70H29V55H44V40H59V25H74V14" fill="none" stroke="#241F2E" stroke-width="8"
      stroke-linecap="round" stroke-linejoin="round"/>
  </g></svg>`

// The maskable and touch icons fill the square, because the device cuts its own shape.
const icons = [
  ['icon-192', 192, 0.9, 18],
  ['icon-512', 512, 0.9, 18],
  ['maskable-512', 512, 0.7, 0],
  ['apple-touch-icon', 180, 0.82, 0],
]

const browser = await chromium.launch()
const page = await browser.newPage()
for (const [name, size, scale, radius] of icons) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>*{margin:0}svg{display:block}</style>${svg(scale, radius)}`)
  const path = fileURLToPath(new URL(`../public/icons/${name}.png`, import.meta.url))
  await page.screenshot({ path, omitBackground: true })
}
await browser.close()
