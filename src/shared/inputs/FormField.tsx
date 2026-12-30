import { CircleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/shared/ui/field'

/** What ties a control to its label, helper and error. */
export type FieldIds = { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }

type FormFieldProps = {
  id: string
  label: string
  helper?: string
  error?: ReactNode
  /** Shown beside the label. */
  aside?: ReactNode
  /** Ids of anything else that describes the control. */
  describedBy?: string
  /**
   * For a field whose error can appear while it is in use. Given, even as null, it is shown under the error, and both
   * are announced politely.
   */
  status?: ReactNode
  children(ids: FieldIds): ReactNode
}

export function FormField({ id, label, helper, error, aside, describedBy, status, children }: FormFieldProps) {
  const describing = [describedBy, helper && `${id}-helper`, error && `${id}-error`].filter(Boolean).join(' ')
  const name = (
    <FieldLabel id={`${id}-label`} htmlFor={id} className="wrap-anywhere">
      {label}
    </FieldLabel>
  )
  const problem = error && (
    <FieldError id={`${id}-error`} className="flex items-start gap-1 wrap-anywhere">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {error}
    </FieldError>
  )

  return (
    <Field className="min-w-0 gap-2">
      {aside ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {name}
          {aside}
        </div>
      ) : (
        name
      )}
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': describing || undefined })}
      {helper && <FieldDescription id={`${id}-helper`}>{helper}</FieldDescription>}
      {status === undefined ? (
        problem
      ) : (
        // In the page before anything is said, and it takes no room while empty.
        <div aria-live="polite" className="flex flex-col gap-2 empty:-mt-2">
          {problem}
          {status}
        </div>
      )}
    </Field>
  )
}
