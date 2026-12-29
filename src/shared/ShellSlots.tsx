import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useWide } from './useWide'

export type SkipLink = { label: string; onSkip: () => void }

type Slots = { sticky: HTMLElement | null; setSkipLink: (link: SkipLink | null) => void }

const SlotsContext = createContext<Slots>({ sticky: null, setSkipLink: () => {} })

export function ShellSlotsProvider({ value, children }: { value: Slots; children: ReactNode }) {
  return <SlotsContext value={value}>{children}</SlotsContext>
}

/** Shows its content in the shell's area that stays on screen. A wide screen has no such content. */
export function StickySlot({ children }: { children: ReactNode }) {
  const { sticky } = useContext(SlotsContext)
  const wide = useWide()
  return !wide && sticky && createPortal(children, sticky)
}

/** Gives the shell its skip link for as long as the caller is on screen. */
// eslint-disable-next-line react-refresh/only-export-components
export function useSkipLink(label: string, onSkip: () => void): void {
  const { setSkipLink } = useContext(SlotsContext)
  const latest = useRef(onSkip)

  useEffect(() => {
    latest.current = onSkip
  })

  useEffect(() => {
    setSkipLink({ label, onSkip: () => latest.current() })
    return () => setSkipLink(null)
  }, [label, setSkipLink])
}
