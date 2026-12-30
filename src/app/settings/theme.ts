import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'futurelab.theme'

declare global {
  interface Window {
    /** Set by public/theme.js, which applies the theme before the page is drawn and holds the rules for it. */
    futureLabTheme?: { choice(): ThemeChoice; apply(choice: ThemeChoice): void }
  }
}

const listeners = new Set<() => void>()

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

export const currentTheme = (): ThemeChoice => window.futureLabTheme?.choice() ?? 'system'

function show(choice: ThemeChoice): void {
  window.futureLabTheme?.apply(choice)
  listeners.forEach((notify) => notify())
}

/** Shows the choice and keeps it for the next visit. */
export function setTheme(choice: ThemeChoice): void {
  show(choice)
  try {
    localStorage.setItem(KEY, choice)
  } catch {
    // The choice then lasts until the page closes.
  }
}

/** Back to the default on screen, without storing it, for when everything stored has just been deleted. */
export function resetTheme(): void {
  show('system')
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  return [useSyncExternalStore(subscribe, currentTheme), setTheme]
}
