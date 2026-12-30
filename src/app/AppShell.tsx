import { cn } from 'cn'
import { Info } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { SettingsDialog } from '@/app/settings/SettingsDialog'
import { coverEdge } from '@/shared/coveredEdges'
import { ShellSlotsProvider, type SkipLink } from '@/shared/ShellSlots'
import { useTall, useWide } from '@/shared/useWide'

const coverTop = (block: HTMLDivElement | null) => (block ? coverEdge('top', block) : undefined)

/** The frame of every screen. `above` sits between the header and the main content. */
export function AppShell({ above, children }: { above?: ReactNode; children: ReactNode }) {
  const wide = useWide()
  const tall = useTall()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [skipLink, setSkipLink] = useState<SkipLink | null>(null)
  const slots = useMemo(() => ({ sticky: slot, setSkipLink }), [slot])

  const header = (
    <header
      key="header"
      className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-6 lg:px-8"
    >
      <h1>FutureLab</h1>
      <SettingsDialog />
    </header>
  )
  // A landmark, so that moving by landmarks reaches the notice, the short verdict and the tabs.
  const sticky = (
    <aside key="sticky" ref={tall ? coverTop : null} className={cn('bg-card', tall && 'sticky top-0 z-10')}>
      <div className="flex items-start gap-1 px-4 py-2 text-sm sm:px-6 lg:px-8">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-semibold">Not ready for real data.</strong> Use made-up numbers.
        </p>
      </div>
      <div ref={setSlot} />
    </aside>
  )

  return (
    <ShellSlotsProvider value={slots}>
      {skipLink && (
        <button type="button" onClick={skipLink.onSkip} className="sr-only text-sm text-link focus:not-sr-only">
          <span className="block px-4 py-2 sm:px-6 lg:px-8">{skipLink.label}</span>
        </button>
      )}
      {/* The order in the page is the order on screen, which is also the order of focus. */}
      {wide ? [sticky, header] : [header, sticky]}
      {above}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">{children}</main>
    </ShellSlotsProvider>
  )
}
