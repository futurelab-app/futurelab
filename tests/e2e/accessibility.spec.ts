import type { Locator, Page } from '@playwright/test'
import { storedRecords } from './database'
import { fullFinances, openStored } from './finances'
import { expect, test } from './fixtures'
import { checkScreen, cutOff, openPlan, openStarter, SAVINGS, SCREENS, showSide } from './screens'
import { noShareSheet } from './sharing'
import { answer } from './starter'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const frames = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

/** What is wrong with where focus is: nowhere, out of view, under something else, or without its outline. */
async function focusProblem(page: Page) {
  await frames(page)
  return page.evaluate(() => {
    const element = document.activeElement
    if (!element || element === document.body) return 'nothing is focused'
    const name = `${element.tagName} ${element.id || element.getAttribute('aria-label') || element.textContent!.slice(0, 40)}`
    const box = element.getBoundingClientRect()
    const top = Math.max(box.top, 0)
    const bottom = Math.min(box.bottom, window.innerHeight)
    const left = Math.max(box.left, 0)
    const right = Math.min(box.right, window.innerWidth)
    if (bottom - top < 4 || right - left < 4) return `out of view: ${name}`

    // A control must be clear at its top and its bottom. A region that fills much of the window only has to show.
    const large = box.height > window.innerHeight / 2
    if (!large && (box.top < -1 || box.bottom > window.innerHeight + 1)) return `cut off: ${name}`
    for (const y of large ? [(top + bottom) / 2] : [top + 2, bottom - 2]) {
      const hit = document.elementFromPoint((left + right) / 2, y)
      if (!hit || !element.contains(hit))
        return `covered by ${hit?.tagName} "${hit?.textContent?.slice(0, 40)}": ${name}`
    }

    // A field with a sign in front is outlined as a whole.
    const outlined = getComputedStyle(element.closest('[data-slot="input-group"]') ?? element)
    if (outlined.outlineStyle === 'none' || parseFloat(outlined.outlineWidth) < 2) return `no focus outline: ${name}`
    return null
  })
}

/** Keys only, with a check of where focus is after every one that moves or acts. */
function keyboard(page: Page, browserName: string) {
  // WebKit keeps buttons out of the plain Tab order on a Mac.
  const forward = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab'

  async function shown(step: string) {
    await expect.poll(() => focusProblem(page), step).toBeNull()
  }

  async function press(key: string) {
    await page.keyboard.press(key)
    await shown(`after ${key}`)
  }

  async function walk(target: Locator, key: string) {
    for (let presses = 0; presses < 80; presses++) {
      await press(key)
      if (await target.evaluate((element) => element === document.activeElement, undefined, { timeout: 20_000 })) return
    }
    await expect(target).toBeFocused()
  }

  return {
    press,
    shown,
    tabTo: (target: Locator) => walk(target, forward),
    backTo: (target: Locator) => walk(target, back),
    type: (text: string) => page.keyboard.type(text),
  }
}

test('the whole flow works with the keyboard alone, with focus always in view', async ({ page, browserName }) => {
  // Every one of the many key presses is checked, which takes a slow computer more than the usual limit.
  test.slow()
  // A running clock, so that the chart finishes drawing.
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await page.goto('./')
  await expect(field(page, 'Birth month')).toBeVisible()
  const keys = keyboard(page, browserName)
  const narrow = page.viewportSize()!.width < 1024

  // The starter form.
  await keys.tabTo(field(page, 'Birth month'))
  await keys.type('Jan')
  for (const [label, value] of [
    ['Birth year', SAVINGS.birthYear],
    ['Retirement age', SAVINGS.retirementAge],
    ['Cash balance', SAVINGS.cash],
    ['Investment balance', SAVINGS.investments],
    ['Yearly income before tax', SAVINGS.income],
    ['Yearly spending', SAVINGS.spending],
  ] as const) {
    await keys.tabTo(field(page, label))
    await keys.type(value)
  }
  await keys.press('Enter')
  await expect(page.getByText('Your money lasts until age 95.', { exact: true })).toBeVisible()
  await keys.shown('after the starter form')

  // An assumption.
  if (narrow) {
    await keys.backTo(tab(page, 'Results'))
    await keys.press('ArrowLeft')
    await expect(tab(page, 'Plan')).toHaveAttribute('aria-selected', 'true')
  }
  // The plan side is the left column of a wide screen, so it lies behind the verdict in the focus order.
  await (narrow ? keys.tabTo : keys.backTo)(field(page, 'Investment return per year'))
  await keys.press('ControlOrMeta+a')
  await keys.type('5')
  await keys.press('Enter')
  await expect.poll(async () => await storedRecords(page)).toContain('"investmentReturn":{"value":0.05')

  // An account.
  await keys.backTo(button(page, 'Add account'))
  await keys.press('Enter')
  await expect(field(page, 'Type')).toBeFocused()
  await keys.type('Brokerage')
  await expect(field(page, 'Type')).toHaveValue('brokerage')
  await keys.tabTo(field(page, 'Name'))
  await keys.type('Bonds')
  await keys.tabTo(field(page, 'Balance'))
  await keys.type('50000')
  await keys.press('Enter')
  await expect(button(page, 'Add account')).toBeFocused()
  await keys.shown('after saving the account')

  // An income and an expense.
  for (const [kind, name] of [
    ['income', 'Part-time work'],
    ['expense', 'Boat upkeep'],
  ] as const) {
    await keys.tabTo(button(page, `Add ${kind}`))
    await keys.press('Enter')
    await expect(field(page, 'Name')).toBeFocused()
    await keys.shown(`in the new ${kind} form`)
    await keys.type(name)
    await keys.tabTo(field(page, 'Amount'))
    await keys.type('500')
    await keys.press('Enter')
    await expect(button(page, `Add ${kind}`)).toBeFocused()
    await expect(button(page, `Edit ${name}`)).toBeVisible()
    await keys.shown(`after saving the ${kind}`)
  }

  // A year of the table.
  if (narrow) {
    await keys.backTo(tab(page, 'Plan'))
    await keys.press('ArrowRight')
    await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'true')
  }
  const year = page.getByRole('button', { name: /^2027/ })
  await keys.tabTo(year)
  await keys.press('Enter')
  await expect(year).toHaveAttribute('aria-expanded', 'true')

  // The other kind of dollars.
  await keys.backTo(button(page, "Today's dollars"))
  await keys.press('ArrowRight')
  await expect(button(page, 'Future dollars')).toBeFocused()
  await keys.press('Space')
  await expect(button(page, 'Future dollars')).toHaveAttribute('aria-pressed', 'true')

  // The theme.
  await keys.backTo(button(page, 'Settings'))
  await keys.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await keys.shown('in Settings')
  await keys.tabTo(button(page, 'System default'))
  await keys.press('ArrowRight')
  await keys.press('ArrowRight')
  await expect(button(page, 'Dark')).toBeFocused()
  await keys.press('Space')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  // Everything deleted.
  await keys.tabTo(button(page, 'Delete all FutureLab data'))
  await keys.press('Enter')
  await expect(button(page, 'Keep my data')).toBeFocused()
  await keys.shown('in the question')
  await keys.tabTo(button(page, 'Delete all data'))
  await keys.press('Enter')
  await expect(field(page, 'Birth month')).toBeFocused()
  await keys.shown('after deleting')
  await expect.poll(async () => await storedRecords(page)).toBe('[]')
})

test('a loan, a month broken down and the backup buttons are reached with the keyboard alone', async ({
  page,
  context,
  browserName,
}) => {
  test.slow()
  await noShareSheet(page)
  // A running clock, so that the chart finishes drawing.
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') })
  await openStored(page, context, fullFinances())
  await expect(button(page, 'Settings')).toBeVisible()
  const keys = keyboard(page, browserName)
  const narrow = page.viewportSize()!.width < 1024

  if (narrow) {
    await keys.tabTo(tab(page, 'Results'))
    await keys.press('ArrowLeft')
    await expect(tab(page, 'Plan')).toHaveAttribute('aria-selected', 'true')
  }
  await keys.tabTo(button(page, 'Add loan'))
  await keys.press('Enter')
  await expect(field(page, 'Type')).toBeFocused()
  await keys.type('Car')
  await expect(field(page, 'Type')).toHaveValue('auto')
  await keys.tabTo(field(page, 'Amount still owed'))
  await keys.type('20000')
  await keys.tabTo(field(page, 'Interest rate per year'))
  await keys.type('6')
  await keys.tabTo(field(page, 'Monthly payment'))
  await keys.type('400')
  // Spending does not include the payment.
  await keys.tabTo(page.getByRole('radio', { name: 'Yes', exact: true }))
  await keys.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
  await keys.tabTo(button(page, 'Save loan'))
  await keys.press('Enter')
  await expect(button(page, 'Edit Car loan')).toBeVisible()
  await expect(button(page, 'Add loan')).toBeFocused()
  await keys.shown('after saving the loan')

  // A month, the next one, and back to the table.
  if (narrow) {
    await keys.backTo(tab(page, 'Plan'))
    await keys.press('ArrowRight')
    await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'true')
  }
  await keys.tabTo(page.getByRole('button', { name: /^2027 / }))
  await keys.press('Enter')
  await keys.tabTo(button(page, 'Details for Feb 2027'))
  await keys.press('Enter')
  const title = page.locator('[data-slot="dialog-content"]').getByRole('heading', { level: 2 })
  await expect(title).toHaveText('February 2027')
  await expect(title).toBeFocused()
  await keys.tabTo(button(page, 'Next month'))
  await keys.press('Enter')
  await expect(title).toHaveText('March 2027')
  await keys.tabTo(button(page, 'Close breakdown'))
  await keys.press('Enter')
  await expect(button(page, 'Details for Mar 2027')).toBeFocused()
  await keys.shown('after the breakdown')

  // The backup buttons.
  await keys.backTo(button(page, 'Settings'))
  await keys.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await keys.tabTo(button(page, 'Save a full backup'))
  const download = page.waitForEvent('download')
  await keys.press('Enter')
  await download
  await expect(page.getByText(/^Backup file made: /)).toBeVisible()
  await keys.tabTo(button(page, 'Save this plan only'))
  await keys.tabTo(button(page, 'Restore a backup file'))
})

/** No tab stop is forced out of order, there is one top heading, and no heading level is skipped. */
async function expectSoundStructure(page: Page) {
  const found = await page.evaluate(() => ({
    positive: [...document.querySelectorAll('[tabindex]')].filter(
      (element) => Number(element.getAttribute('tabindex')) > 0,
    ).length,
    levels: [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter((heading) => heading.checkVisibility() && !heading.closest('[role="dialog"], [role="alertdialog"]'))
      .map((heading) => Number(heading.tagName[1])),
  }))
  expect(found.positive).toBe(0)
  expect(found.levels.filter((level) => level === 1)).toHaveLength(1)
  expect(found.levels[0]).toBe(1)
  expect(found.levels.filter((level, index) => index > 0 && level > found.levels[index - 1]! + 1)).toEqual([])
}

for (const scheme of ['light', 'dark'] as const) {
  for (const screen of SCREENS) {
    test(`${screen.name} passes the automated scan in the ${scheme} theme`, async ({ page, context }) => {
      // Nothing is half way through a fade while it is measured.
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await screen.open(page, context)
      await checkScreen(page)
      await expectSoundStructure(page)
    })
  }
}

for (const screen of SCREENS) {
  test(`${screen.name} fits 320px with text twice as large`, async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 640 })
    await screen.open(page, context)
    await page.evaluate(() => document.fonts.ready)
    expect(await cutOff(page), 'at the usual text size').toEqual([])

    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    await frames(page)

    expect(await cutOff(page), 'with text twice as large').toEqual([])
  })
}

/** Controls smaller than a finger needs. A radio button is pressed by its whole label. */
const smallTargets = (page: Page) =>
  page.evaluate(() => {
    const controls =
      'button, a[href], select, textarea, input:not([type="hidden"], [type="radio"], [type="checkbox"]), summary, [role="radio"]'
    return [...document.querySelectorAll(controls)].flatMap((control) => {
      if (control.closest('[inert], [aria-hidden="true"], .sr-only') || !control.checkVisibility()) return []
      const target =
        control.getAttribute('role') === 'radio'
          ? control.closest('label')!
          : (control.closest('[data-slot="input-group"]') ?? control)
      const { width, height } = target.getBoundingClientRect()
      const name = control.getAttribute('aria-label') || control.id || control.textContent!.trim()
      return height >= 43.5 && width >= 43.5 ? [] : [`${control.tagName} ${name}: ${width} by ${height}`]
    })
  })

for (const screen of SCREENS) {
  test(`${screen.name} has controls large enough to touch`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'phone', 'touch screens only')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await screen.open(page, context)
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)

    expect(await smallTargets(page)).toEqual([])
  })
}

/** The elements that would move or fade over time. */
const moving = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')].flatMap((element) =>
      ['', '::before', '::after'].flatMap((part) => {
        const style = getComputedStyle(element, part || null)
        const lasts = (durations: string) => durations.split(', ').some((duration) => parseFloat(duration) > 0)
        const transitions = style.transitionProperty !== 'none' && lasts(style.transitionDuration)
        const animates = style.animationName !== 'none' && lasts(style.animationDuration)
        return transitions || animates ? [`${element.tagName} ${element.className}${part}`] : []
      }),
    ),
  )

test('reduced motion stops transitions and animations', async ({ page }) => {
  await openPlan(page)
  await button(page, 'Settings').click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  // Without the preference there is movement to stop.
  expect((await moving(page)).length).toBeGreaterThan(0)

  await page.emulateMedia({ reducedMotion: 'reduce' })

  expect(await moving(page)).toEqual([])
  await button(page, 'Close').click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  expect(await moving(page)).toEqual([])
})

for (const [kind, name] of [
  ['an accent and an emoji', 'Épargne d’été 🏖️'],
  ['right-to-left letters', 'חיסכון ליום גשום'],
] as const) {
  test(`a name with ${kind} is read in full in its row, its button and its dialog`, async ({ page }) => {
    await openStarter(page)
    await answer(page, SAVINGS)
    await button(page, 'Show my projection').click()
    await showSide(page, 'Plan')

    for (const [section, item] of [
      ['Accounts', 'account'],
      ['Income', 'income'],
      ['Expenses', 'expense'],
    ] as const) {
      const region = page.getByRole('region', { name: section, exact: true })
      await region.getByRole('button', { name: `Add ${item}` }).click()
      await field(page, 'Name').fill(name)
      await field(page, item === 'account' ? 'Balance' : 'Amount').fill('100')
      if (item === 'account') await field(page, 'Type').selectOption('savings')
      await button(page, `Save ${item}`).click()

      const row = region.getByRole('listitem').filter({ hasText: name })
      await expect(row).toHaveCount(1)
      const edit = row.getByRole('button')
      await expect(edit).toHaveAccessibleName(`Edit ${name}`)
      await edit.click()
      await expect(page.getByRole('form')).toHaveAccessibleName(`Edit ${name}`)
      await button(page, `Delete ${item}`).click()
      await expect(page.getByRole('alertdialog')).toHaveAccessibleName(`Delete ${name}?`)
      await button(page, 'Keep it').click()
      await button(page, 'Cancel').click()
      await expect(page.getByRole('form')).toHaveCount(0)
    }
  })
}

/** The contrast table of the interface rules: each pair of colors with its ratio in light and in dark. */
const CONTRAST: [string, string, number, number | null][] = [
  ['foreground', 'background', 16.34, 15.58],
  ['foreground', 'card', 15.02, 14.22],
  ['foreground', 'popover', 17.15, 13.03],
  ['muted-foreground', 'background', 6.44, 7.87],
  ['muted-foreground', 'card', 5.92, 7.19],
  ['muted-foreground', 'popover', 6.76, 6.58],
  ['foreground', 'accent', 13.9, 11.86],
  ['muted-foreground', 'accent', 5.48, 5.99],
  ['primary-foreground', 'primary', 7.23, 7.23],
  ['primary-foreground', 'primary 80% on background', 8.56, 4.94],
  ['link', 'background', 7.01, 8.38],
  ['link', 'card', 6.44, 7.65],
  ['input', 'background', 3.78, 4.29],
  ['input', 'card', 3.47, 3.92],
  ['input', 'popover', 3.97, 3.59],
  ['warning', 'background', 7.13, 11.27],
  ['warning', 'warning-surface', 6.62, 8.96],
  ['foreground', 'warning-surface', 15.17, 12.39],
  ['muted-foreground', 'warning-surface', 5.98, 6.26],
  ['destructive', 'background', 6.23, 8.79],
  ['destructive', 'popover', 6.54, 7.35],
  ['destructive', 'destructive-surface', 5.67, 7.11],
  ['foreground', 'destructive-surface', 14.87, 12.61],
  // The chart's edges are the link color.
  ['link', 'background', 7.01, 8.38],
  ['link', 'chart-cash', 5.69, 4.68],
  ['link', 'primary', 3.32, null],
  ['primary', 'chart-cash', 1.72, 4.68],
]

for (const [scheme, column] of [
  ['light', 2],
  ['dark', 3],
] as const) {
  test(`the colors in use have the contrast the interface rules give, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openStarter(page)

    const measured = await page.evaluate((pairs) => {
      const root = getComputedStyle(document.documentElement)
      const channels = (token: string) => {
        const hex = root.getPropertyValue(`--${token}`).trim()
        // The build shortens a color such as #ffffff to #fff.
        const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex
        return [1, 3, 5].map((at) => parseInt(full.slice(at, at + 2), 16))
      }
      const color = (name: string): number[] => {
        const [token, , , under] = name.split(' ')
        if (!under) return channels(token!)
        const below = channels(under)
        return channels(token!).map((value, at) => Math.round(value * 0.8 + below[at]! * 0.2))
      }
      const luminance = (name: string) => {
        const [red, green, blue] = color(name).map((value) => {
          const part = value / 255
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
      }
      return pairs.map(([first, second]) => {
        const [high, low] = [luminance(first!), luminance(second!)].sort((a, b) => b - a)
        return (high! + 0.05) / (low! + 0.05)
      })
    }, CONTRAST)

    const wrong = CONTRAST.flatMap((pair, index) => {
      const expected = pair[column]
      const ratio = measured[index]!
      return expected === null || Math.abs(ratio - expected) <= 0.02
        ? []
        : [`${pair[0]} on ${pair[1]}: ${ratio.toFixed(2)}, not ${expected}`]
    })
    expect(wrong).toEqual([])
  })
}
