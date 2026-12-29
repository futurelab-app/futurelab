import { Check, CircleAlert } from 'lucide-react'
import type { MouseEvent } from 'react'
import { Button } from '@/shared/ui/button'
import type { useAutosave } from './useAutosave'

type Autosave = Pick<
  ReturnType<typeof useAutosave>,
  'conflict' | 'failed' | 'unsaved' | 'readOnly' | 'flush' | 'keepMine' | 'useTheirs'
>

type Props = {
  autosave: Autosave
  /** The control the messages are about. */
  id: string
  /** The saved value as a sentence names it. */
  quote: string
}

/** What is said under an error: the value the projection still uses. */
export function AutosaveError({ message, quote }: { message: string; quote: string }) {
  return (
    <span className="flex flex-col">
      <span>{message}</span>
      <span className="text-muted-foreground">The projection still uses {quote}.</span>
    </span>
  )
}

export function SavedMark({ saved }: { saved: boolean }) {
  return (
    <span aria-live="polite" className="text-sm text-muted-foreground">
      {saved && (
        <span className="flex items-center gap-1">
          <Check aria-hidden="true" className="size-4" />
          Saved
        </span>
      )}
    </span>
  )
}

/** Why the typed value is not the saved one, with what can be done about it. */
export function AutosaveStatus({ autosave, id, quote }: Props) {
  const { conflict, failed, unsaved, readOnly } = autosave
  if (!conflict && !failed && !unsaved) return null

  const press = (action: () => void) => (event: MouseEvent) => {
    action()
    // A button pressed by keyboard goes away with its message, so focus returns to the control.
    if (event.detail === 0) document.getElementById(id)?.focus()
  }
  const button = (text: string, action: () => void) => (
    <Button type="button" variant="outline" aria-describedby={`${id}-label`} onClick={press(action)}>
      {text}
    </Button>
  )
  const line = (text: string) => (
    <p className={conflict ? 'flex items-start gap-1' : 'flex items-start gap-1 text-destructive'}>
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {text}
    </p>
  )

  return (
    <div id={`${id}-status`} className="flex flex-col items-start gap-2 text-sm">
      {conflict ? (
        <>
          {line('This value changed in another tab.')}
          <p>The projection still uses {quote}.</p>
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              {button('Keep mine', autosave.keepMine)}
              {button('Use theirs', autosave.useTheirs)}
            </div>
          )}
        </>
      ) : (
        <>
          {line(failed ? 'Not saved. Device storage may be full.' : 'Not saved.')}
          {!readOnly && button('Try again', autosave.flush)}
        </>
      )}
    </div>
  )
}
