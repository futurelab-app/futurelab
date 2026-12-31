import { createHash } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'

// Derived from the working directory, so two checkouts testing at once use different ports.
const derived = 4200 + (createHash('sha256').update(process.cwd()).digest().readUInt16BE(0) % 700)
const port = Number(process.env.E2E_PORT) || derived
const url = `http://localhost:${port}/futurelab/`

export default defineConfig({
  testDir: 'tests/e2e',
  // Four times the usual limits, because the computers that test a release can be that much slower.
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // One more try, so that a single slow moment does not stop a release. The report still names the test.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['line']] : 'line',
  use: { baseURL: url },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'phone', use: { ...devices['iPhone 15'] } },
  ],
  webServer: {
    command: `npx vite preview --base /futurelab/ --port ${port} --strictPort`,
    url,
    reuseExistingServer: false,
  },
})
