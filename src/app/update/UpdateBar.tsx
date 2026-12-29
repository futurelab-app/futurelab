import { applyUpdate, postponeUpdate, useUpdateState, type UpdateState } from '@/app/update/update'
import { goToFirstDraft, useHasDraft } from '@/shared/drafts'
import { Button } from '@/shared/ui/button'

type Shown = Exclude<UpdateState, 'none' | 'later'> | 'draft'

const TEXT: Record<Shown, string> = {
  ready: 'A new version of FutureLab is ready.',
  draft: 'Save or discard your changes before updating.',
  draftElsewhere: 'Another FutureLab tab has unsaved changes. Save them there first.',
  updating: 'Updating…',
  failed: "The update didn't finish. Your data is safe to keep using in this version.",
}

// Room for the outline around a focused field.
const GAP = 8

// Keeps the end of the page, and whatever is focused there, clear of the bar.
function reserveSpace(bar: HTMLElement) {
  const root = document.documentElement
  const observer = new ResizeObserver(() => {
    document.body.style.paddingBottom = root.style.scrollPaddingBottom = `${bar.offsetHeight + GAP}px`
  })
  observer.observe(bar)

  // Safari ignores the scroll padding when focus moves. Only for visible focus, so a clicked button never moves away.
  const reveal = ({ target }: FocusEvent) =>
    requestAnimationFrame(() => {
      const field = target as Element
      if (!bar.contains(field) && field.matches(':focus-visible')) field.scrollIntoView({ block: 'nearest' })
    })
  document.addEventListener('focusin', reveal)

  return () => {
    document.removeEventListener('focusin', reveal)
    observer.disconnect()
    document.body.style.paddingBottom = root.style.scrollPaddingBottom = ''
  }
}

function Actions({ shown }: { shown: Shown }) {
  switch (shown) {
    case 'ready':
    case 'updating': {
      const busy = shown === 'updating'
      return (
        <>
          <Button onClick={() => void applyUpdate()} disabled={busy} focusableWhenDisabled>
            Update now
          </Button>
          <Button variant="outline" onClick={postponeUpdate} disabled={busy} focusableWhenDisabled>
            Later
          </Button>
        </>
      )
    }
    case 'draft':
      return (
        <>
          <Button variant="outline" onClick={goToFirstDraft}>
            Go to the change
          </Button>
          <Button variant="outline" onClick={postponeUpdate}>
            Later
          </Button>
        </>
      )
    case 'draftElsewhere':
      return (
        <Button variant="outline" onClick={() => void applyUpdate()}>
          Check again
        </Button>
      )
    case 'failed':
      return (
        <Button variant="outline" onClick={() => void applyUpdate()}>
          Try again
        </Button>
      )
  }
}

export function UpdateBar() {
  const state = useUpdateState()
  const hasDraft = useHasDraft()
  const hidden = state === 'none' || state === 'later'
  // An entry in this tab comes first, except while an update that was already asked for runs.
  const shown: Shown | null = hidden ? null : hasDraft && state !== 'updating' ? 'draft' : state

  return (
    // The live region stays in the page, so that the bar is announced when it appears.
    <div aria-live="polite">
      {shown && (
        <section
          ref={reserveSpace}
          aria-label="App update"
          className="fixed inset-x-0 bottom-0 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm sm:px-6 lg:px-8"
        >
          <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p>{TEXT[shown]}</p>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Actions shown={shown} />
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
