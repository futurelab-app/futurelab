import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'

const LOCK = 'futurelab-draft'

// Each entry is the latest way back to one unsaved entry, oldest first.
const drafts = new Set<RefObject<() => void>>()
const listeners = new Set<() => void>()
let release: (() => void) | undefined

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

// One shared lock stands for all of this tab's drafts. Other tabs see it, and closing the tab releases it.
function syncLock(): void {
  if (drafts.size > 0 === !!release) return
  if (release) {
    release()
    release = undefined
    return
  }
  const ended = new Promise<void>((resolve) => (release = resolve))
  // Refused where storage is blocked, and other tabs then cannot be told.
  navigator.locks?.request(LOCK, { mode: 'shared' }, () => ended).catch(() => {})
}

function changed(): void {
  syncLock()
  listeners.forEach((notify) => notify())
}

/** Registers an unsaved entry while `active`. `goToChange` shows and focuses it. */
export function useDraft(active: boolean, goToChange: () => void): void {
  const latest = useRef(goToChange)

  useEffect(() => {
    latest.current = goToChange
  })

  useEffect(() => {
    if (!active) return
    drafts.add(latest)
    changed()
    return () => {
      drafts.delete(latest)
      changed()
    }
  }, [active])
}

export const hasDraftHere = (): boolean => drafts.size > 0

export function useHasDraft(): boolean {
  return useSyncExternalStore(subscribe, hasDraftHere)
}

export function goToFirstDraft(): void {
  drafts.values().next().value?.current()
}

export async function anyDraftInOtherTabs(): Promise<boolean> {
  if (!navigator.locks) return false
  // A lock taken for this question shows which listed locks are this tab's, even one that is being released.
  const asking = `${LOCK}-check-${crypto.randomUUID()}`
  try {
    return await navigator.locks.request(asking, async () => {
      const { held = [] } = await navigator.locks.query()
      const here = held.find((lock) => lock.name === asking)?.clientId
      return held.some((lock) => lock.name === LOCK && lock.clientId !== here)
    })
  } catch {
    return false
  }
}

/** For a button that reloads: with something unsaved, it goes to that entry instead. */
export function reloadUnlessDraft(): void {
  if (hasDraftHere()) goToFirstDraft()
  else window.location.reload()
}
