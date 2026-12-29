import { useSyncExternalStore } from 'react'

export type InstallState = { kind: 'installed' } | { kind: 'offered'; install(): void } | { kind: 'steps' }

type InstallPromptEvent = Event & { prompt(): Promise<unknown> }

const listeners = new Set<() => void>()
let offer: InstallPromptEvent | null = null
let installedNow = false

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

function keep(next: InstallPromptEvent | null): void {
  offer = next
  listeners.forEach((notify) => notify())
}

/** Has to run before the first render, because the browser can offer at once and does not repeat itself. */
export function watchInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    keep(event as InstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => {
    installedNow = true
    keep(null)
  })
}

// Safari on iPhone says it runs as an app in its own way.
const runningAsApp = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

function kind(): InstallState['kind'] {
  if (installedNow || runningAsApp()) return 'installed'
  return offer ? 'offered' : 'steps'
}

function install(): void {
  const asking = offer
  // An offer can be used only once.
  keep(null)
  asking?.prompt().catch(() => {})
}

export function useInstall(): InstallState {
  const current = useSyncExternalStore(subscribe, kind)
  return current === 'offered' ? { kind: current, install } : { kind: current }
}

/** An iPhone or iPad, where installing goes through the Share menu. An iPad can call itself a Mac. */
export const isAppleTouchDevice = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
