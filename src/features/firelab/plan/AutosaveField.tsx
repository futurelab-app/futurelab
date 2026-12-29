import type { KeyboardEvent, ReactNode } from 'react'
import type { PlanDoc } from '@/domain/plan'
import { FormField, type FieldIds } from '@/shared/inputs/FormField'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { AutosaveError, AutosaveStatus, SavedMark } from './AutosaveStatus'
import { useAutosave, type ValueSpec } from './useAutosave'

/** What a text control needs to save as it goes. */
export type ControlProps = FieldIds & {
  value: string
  readOnly: boolean
  onChange(text: string): void
  onFocus(): void
  onBlur(): void
  onKeyDown(event: KeyboardEvent): void
}

type Props = {
  plan: PlanDoc
  spec: ValueSpec<string>
  id: string
  label: string
  helper?: string
  badge?: string
  note?: string
  /** Whether putting the default back is offered. */
  canReset?: boolean
  /** The saved value as a sentence names it, such as "6%". */
  quote(saved: string): string
  children(control: ControlProps): ReactNode
}

/** One value of the plan that is saved as it is typed, once it is valid. */
export function AutosaveField(props: Props) {
  const { plan, spec, id, label, helper, badge, note, canReset, quote, children } = props
  const autosave = useAutosave(plan, spec, () => id)
  const { value, savedText, error, conflict, failed, unsaved, readOnly } = autosave
  const describedBy = [badge && `${id}-badge`, (conflict || failed || unsaved) && `${id}-status`, note && `${id}-note`]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="flex flex-col items-start gap-2">
      <FormField
        id={id}
        label={label}
        helper={helper}
        describedBy={describedBy}
        error={error && <AutosaveError message={error} quote={quote(savedText)} />}
        aside={
          <>
            {badge && <Badge id={`${id}-badge`}>{badge}</Badge>}
            <SavedMark saved={autosave.saved} />
          </>
        }
        status={<AutosaveStatus autosave={autosave} id={id} quote={quote(savedText)} />}
      >
        {(ids) =>
          children({
            ...ids,
            value,
            readOnly,
            onChange: autosave.type,
            onFocus: autosave.focus,
            onBlur: autosave.blur,
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) autosave.flush()
            },
          })
        }
      </FormField>
      {note && (
        <p id={`${id}-note`} className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
      {canReset && !readOnly && !autosave.resetting && (
        <Button
          type="button"
          variant="link"
          className="px-0"
          aria-describedby={`${id}-label`}
          onClick={(event) => {
            autosave.reset()
            if (event.detail === 0) document.getElementById(id)?.focus()
          }}
        >
          Reset to default
        </Button>
      )}
    </div>
  )
}
