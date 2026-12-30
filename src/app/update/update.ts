import { useSyncExternalStore } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { anyDraftInOtherTabs, hasDraftHere } from '@/shared/drafts'
import { showToast } from '@/shared/ui/toast'

export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION

export type UpdateState = 'none' | 'ready' | 'later' | 'draftElsewhere' | 'updating' | 'failed'

const STUCK_AFTER_MS = 10_000
const LOAD_ERROR_KEY = 'futurelab.loadErrorReload'
// What browsers throw when service workers are switched off, as in some private windows.
const UNSUPPORTED = ['SecurityError', 'NotSupportedError']

const listeners = new Set<() => void>()
let offlineReady = false
let leaving = false
let updateState: UpdateState = 'none'
let reloading = false
let stuck: number | undefined
let channel: BroadcastChannel | undefined
// Whether a person has asked for the update, in this tab or another.
let asked = false

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

const notifyAll = () => listeners.forEach((notify) => notify())

function markOfflineReady(): void {
  offlineReady = true
  notifyAll()
}

function setUpdateState(next: UpdateState): void {
  window.clearTimeout(stuck)
  updateState = next
  notifyAll()
}

/** The one way an update reloads the page: never over a draft, and only once. */
function reloadWhenSafe(): void {
  if (hasDraftHere()) {
    // The new version is in charge. The page stays, and the bar offers the update once the draft ends.
    if (updateState !== 'later') setUpdateState('ready')
    return
  }
  if (reloading) return
  reloading = true
  window.clearTimeout(stuck)
  window.location.reload()
}

function onWaitingChange(event: Event): void {
  const { state } = event.target as ServiceWorker
  // A worker also takes over by itself once no tab is under the old one's control. Nobody chose that.
  if (state === 'activated' && asked) reloadWhenSafe()
  // A newer version took its place.
  if (state === 'redundant') void watchWaitingWorker()
}

/** Every tab watches, because a tab that no worker controls hears of the takeover in no other way. */
export async function watchWaitingWorker(): Promise<ServiceWorker | null> {
  const waiting = (await navigator.serviceWorker.getRegistration())?.waiting ?? null
  waiting?.addEventListener('statechange', onWaitingChange)
  return waiting
}

/** Another tab asked for the update, so this one moves too. */
async function onAskedElsewhere(): Promise<void> {
  asked = true
  // The new version may already be in charge, with nothing left to watch.
  if (!(await watchWaitingWorker()) && updateState !== 'none') reloadWhenSafe()
}

export async function applyUpdate(): Promise<void> {
  if (updateState === 'updating') return
  // Also pressed away from the bar, which then appears with the way back to the entry.
  if (hasDraftHere()) return setUpdateState('ready')
  setUpdateState('updating')
  // The limit starts with the press, so that a check that never answers cannot leave "Updating…" up.
  stuck = window.setTimeout(() => setUpdateState('failed'), STUCK_AFTER_MS)
  try {
    if (await anyDraftInOtherTabs()) return setUpdateState('draftElsewhere')
    const waiting = await watchWaitingWorker()
    // Typing can start while the checks run.
    if (hasDraftHere()) return setUpdateState('ready')
    asked = true
    channel?.postMessage('apply')
    // Another tab already applied it.
    if (!waiting) return reloadWhenSafe()
    waiting.postMessage({ type: 'SKIP_WAITING' })
  } catch {
    setUpdateState('failed')
  }
}

export function postponeUpdate(): void {
  setUpdateState('later')
}

function checkForUpdate(): void {
  if (document.visibilityState !== 'visible') return
  // Being offline is normal here, and the next visit looks again.
  navigator.serviceWorker
    ?.getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {})
}

/** A part of the app that cannot load means this tab is out of date. */
function onLoadError(): void {
  // WebKit also fails a load that a reload or a closed page cuts off.
  if (leaving) return
  // Over a draft this only shows the bar, so the one reload is kept for later.
  if (!hasDraftHere()) {
    // Once per build, so that a file that never loads cannot reload the page forever.
    try {
      if (window.sessionStorage.getItem(LOAD_ERROR_KEY) === import.meta.url) return
      window.sessionStorage.setItem(LOAD_ERROR_KEY, import.meta.url)
    } catch {
      return
    }
  }
  reloadWhenSafe()
}

export function startUpdates(): void {
  // WebKit fails a registration that is still loading when the page is reloaded or left.
  // Only beforeunload fires early enough to tell that apart from a worker that cannot load.
  window.addEventListener('beforeunload', () => (leaving = true))
  // A person can choose to stay. Using the page again shows that they did.
  for (const use of ['pointerdown', 'keydown']) window.addEventListener(use, () => (leaving = false), { capture: true })
  window.addEventListener('vite:preloadError', onLoadError)
  document.addEventListener('visibilitychange', checkForUpdate)
  channel = new BroadcastChannel('futurelab-update')
  channel.onmessage = () => void onAskedElsewhere()
  // An offline copy kept from an earlier visit raises no event, so it is looked for, before registering.
  const copied = Promise.resolve(navigator.serviceWorker?.getRegistration()).then(
    (registration) => !!registration?.active,
    () => false,
  )
  void copied.then((had) => had && markOfflineReady())
  let announced = false
  registerSW({
    onNeedRefresh() {
      // A visit that answered "Later" is not asked again.
      if (updateState === 'none') setUpdateState('ready')
      void watchWaitingWorker()
    },
    onNeedReload: reloadWhenSafe,
    onOfflineReady() {
      markOfflineReady()
      // Said when the first offline copy is complete, and not again when a later version replaces it.
      void copied.then((had) => {
        if (had || announced) return
        announced = true
        showToast('offline', 'Ready to use offline.')
      })
    },
    onRegisterError(error: unknown) {
      const unsupported = (error instanceof Error || error instanceof DOMException) && UNSUPPORTED.includes(error.name)
      if (!unsupported && !leaving) console.error(error)
    },
  })
}

export function useOfflineReady(): boolean {
  return useSyncExternalStore(subscribe, () => offlineReady)
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, () => updateState)
}
