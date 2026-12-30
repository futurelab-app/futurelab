// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTheme, setTheme, useTheme, type ThemeChoice } from '@/app/settings/theme'

const KEY = 'futurelab.theme'
const SCRIPT = readFileSync('public/theme.js', 'utf8')
const LIGHT = '#FAF9FB'
const DARK = '#141218'

/** The system setting, which a test can change. */
const system = Object.assign(new EventTarget(), { matches: false })

function setSystem(dark: boolean) {
  system.matches = dark
  act(() => void system.dispatchEvent(new Event('change')))
}

/** What the page does before the app starts. */
const openPage = () => new Function(SCRIPT)()

const applied = () => [
  document.documentElement.dataset.theme,
  document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
]

beforeEach(() => {
  system.matches = false
  window.matchMedia = () => system as unknown as MediaQueryList
  document.head.innerHTML = '<meta name="theme-color" content="">'
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('theme', () => {
  it.each([
    [null, false, 'system', 'light'],
    [null, true, 'system', 'dark'],
    ['system', true, 'system', 'dark'],
    ['light', true, 'light', 'light'],
    ['dark', false, 'dark', 'dark'],
    ['purple', true, 'system', 'dark'],
  ] as const)('with %s stored and a dark system %s, shows %s as %s', (stored, dark, choice, shown) => {
    if (stored) localStorage.setItem(KEY, stored)
    system.matches = dark

    openPage()

    expect(renderHook(() => useTheme()).result.current[0]).toBe(choice)
    expect(applied()).toEqual([shown, shown === 'dark' ? DARK : LIGHT])
  })

  it('can be set without a screen, as a restore does', () => {
    openPage()
    const { result } = renderHook(() => useTheme())

    act(() => setTheme('dark'))

    expect(result.current[0]).toBe('dark')
    expect(applied()).toEqual(['dark', DARK])
    expect(localStorage.getItem(KEY)).toBe('dark')
  })

  it('applies a choice at once and keeps it for the next visit', () => {
    openPage()
    const { result } = renderHook(() => useTheme())

    act(() => result.current[1]('dark'))

    expect(result.current[0]).toBe('dark')
    expect(applied()).toEqual(['dark', DARK])
    expect(localStorage.getItem(KEY)).toBe('dark')
  })

  it.each<[ThemeChoice, string]>([
    ['system', 'dark'],
    ['light', 'light'],
    ['dark', 'dark'],
  ])('with %s chosen, a system that turns dark shows %s', (choice, shown) => {
    openPage()
    const { result } = renderHook(() => useTheme())
    act(() => result.current[1](choice))

    setSystem(true)

    expect(applied()[0]).toBe(shown)
  })

  it('still applies a choice when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    openPage()
    const { result } = renderHook(() => useTheme())

    act(() => result.current[1]('dark'))
    setSystem(false)

    expect(result.current[0]).toBe('dark')
    expect(applied()).toEqual(['dark', DARK])
  })

  it('goes back to the system setting without storing anything', () => {
    localStorage.setItem(KEY, 'dark')
    openPage()
    const { result } = renderHook(() => useTheme())
    localStorage.clear()

    act(() => resetTheme())

    expect(result.current[0]).toBe('system')
    expect(applied()).toEqual(['light', LIGHT])
    expect(localStorage.length).toBe(0)
  })
})
