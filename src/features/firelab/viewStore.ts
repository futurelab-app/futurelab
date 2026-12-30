import { create } from 'zustand'
import type { DollarMode } from '@/engines/projection/summary'

// What to look at, never plan data.
const KEY = 'futurelab.dollarMode'

function stored(): DollarMode {
  try {
    return localStorage.getItem(KEY) === 'future' ? 'future' : 'today'
  } catch {
    return 'today'
  }
}

type ViewState = { mode: DollarMode; setMode: (mode: DollarMode) => void }

const useViewStore = create<ViewState>()((set) => ({
  mode: stored(),
  setMode(mode) {
    set({ mode })
    try {
      localStorage.setItem(KEY, mode)
    } catch {
      // The choice then lasts until the page closes.
    }
  },
}))

export const currentDollarMode = (): DollarMode => useViewStore.getState().mode

export const setDollarMode = (mode: DollarMode): void => useViewStore.getState().setMode(mode)

/** Back to the default on screen, without storing it, for when everything stored has just been deleted. */
export function resetDollarMode(): void {
  useViewStore.setState({ mode: 'today' })
}

/** The kind of dollars every result is shown in, today's until another is chosen. */
export function useDollarMode(): [DollarMode, (mode: DollarMode) => void] {
  return [useViewStore((state) => state.mode), useViewStore((state) => state.setMode)]
}
