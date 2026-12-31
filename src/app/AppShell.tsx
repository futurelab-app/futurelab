import { cn } from 'cn'
import { useMemo, useState, type ReactNode } from 'react'
import { SettingsDialog } from '@/app/settings/SettingsDialog'
import { coverEdge } from '@/shared/coveredEdges'
import { ShellSlotsProvider, type SkipLink } from '@/shared/ShellSlots'
import { useTall } from '@/shared/useWide'

const coverTop = (block: HTMLDivElement | null) => (block ? coverEdge('top', block) : undefined)

/** The frame of every screen. `above` sits between the header and the main content. */
export function AppShell({ above, children }: { above?: ReactNode; children: ReactNode }) {
  const tall = useTall()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [skipLink, setSkipLink] = useState<SkipLink | null>(null)
  const slots = useMemo(() => ({ sticky: slot, setSkipLink }), [slot])

  return (
    <ShellSlotsProvider value={slots}>
      {skipLink && (
        <button type="button" onClick={skipLink.onSkip} className="sr-only text-sm text-link focus:not-sr-only">
          <span className="block px-4 py-2 sm:px-6 lg:px-8">{skipLink.label}</span>
        </button>
      )}
      <header className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-6 lg:px-8">
        <h1>FutureLab</h1>
        <SettingsDialog />
      </header>
      {/* A landmark, so that moving by landmarks reaches the short verdict and the tabs. Hidden while it holds neither. */}
      <aside
        ref={tall ? coverTop : null}
        className={cn('bg-card has-[>div:empty]:hidden', tall && 'sticky top-0 z-10')}
      >
        <div ref={setSlot} />
      </aside>
      {above}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">{children}</main>
    </ShellSlotsProvider>
  )
}
