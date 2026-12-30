import { expect, test as base } from '@playwright/test'

declare global {
  interface Window {
    reportViolation(violation: string): Promise<void>
  }
}

export type Guard = {
  /** Waits for a recorded problem containing `name`, then removes it so the test can pass. */
  expectAndClear(name: string): Promise<void>
}

// WebKit on macOS now and then hands a page a pointer event with no coordinates. Playwright's own check of what a click
// hit then throws inside the page, and Playwright clicks again. Only that throw is let through: it comes from the script
// Playwright puts into the page, which has no address, so nothing the app ran is in its stack.
const fromPlaywrightsHitCheck = ({ message, stack = '' }: Error) =>
  message === 'The provided value is non-finite' && stack.includes('at expectHitTarget (') && !stack.includes('://')

export const test = base.extend<{ guard: Guard }>({
  guard: [
    async ({ context, baseURL }, use) => {
      const app = new URL(baseURL!)
      let problems: string[] = []

      // A binding and an init script reach every tab and survive reloads.
      await context.exposeBinding('reportViolation', (_source, violation: string) => {
        problems.push(`violation: ${violation}`)
      })
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          void window.reportViolation(`${event.effectiveDirective} ${event.blockedURI}`)
        })
      })
      context.on('request', (request) => {
        const url = new URL(request.url())
        if (url.protocol === 'data:' || url.protocol === 'blob:') return
        if (url.origin !== app.origin || !url.pathname.startsWith(app.pathname)) {
          problems.push(`outside request: ${request.url()}`)
        }
      })
      context.on('weberror', (weberror) => {
        const error = weberror.error()
        // The stack says whose code threw.
        if (!fromPlaywrightsHitCheck(error)) problems.push(`page error: ${error.message}\n${error.stack}`)
      })
      context.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`)
      })

      await use({
        async expectAndClear(name) {
          await expect.poll(() => problems.join('\n')).toContain(name)
          // The browser also logs each violation to the console.
          const isViolation = name.startsWith('violation:')
          problems = problems.filter(
            (problem) =>
              !problem.includes(name) &&
              !(isViolation && problem.startsWith('console error:') && problem.includes('Content Security Policy')),
          )
        },
      })

      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
