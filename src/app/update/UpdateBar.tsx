import { CircleAlert } from 'lucide-react'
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
    case 'failed':
      return (
        <Button variant="outline" onClick={() => void applyUpdate()}>
          {shown === 'failed' ? 'Try again' : 'Check again'}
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
          aria-label="App update"
          className="pointer-events-auto border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm sm:px-6 lg:px-8"
        >
          <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            {shown === 'failed' ? (
              <p className="flex items-start gap-1">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                {TEXT[shown]}
              </p>
            ) : (
              <p>{TEXT[shown]}</p>
            )}
            <div className="flex shrink-0 flex-wrap gap-2">
              <Actions shown={shown} />
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
