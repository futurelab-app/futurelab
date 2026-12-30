import { useSyncExternalStore } from 'react'

export type Notice = {
  text: string
  /** The way back, with the words of its button. */
  undo: { label: string; run(): Promise<void> } | null
}

const listeners = new Set<() => void>()
let shown: Notice | null = null

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

function set(next: Notice | null): void {
  shown = next
  listeners.forEach((notify) => notify())
}

/** One notice at a time: a new one takes the place of the last. */
export const showNotice = (notice: Notice): void => set(notice)

export const dismissNotice = (): void => set(null)

export function useNotice(): Notice | null {
  return useSyncExternalStore(subscribe, () => shown)
}
