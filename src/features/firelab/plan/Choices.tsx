import { CircleAlert } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { FieldError, FieldLegend, FieldSet } from '@/shared/ui/field'
import { Label } from '@/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'

type Choice<Value extends string> = { value: Value; label: string; disabled?: boolean }

type ChoiceListProps<Value extends string> = {
  id: string
  /** The element that names the radio buttons. */
  labelledBy: string
  options: readonly Choice<Value>[]
  /** Blank while nothing is chosen. */
  value: Value | ''
  onChange(value: Value): void
  /** The element that says what is wrong with the answer. */
  errorId?: string
  /** The element that says why an option cannot be chosen. */
  disabledReasonId?: string
  /** Takes focus when a save is refused. */
  inputRef?: Ref<HTMLElement>
}

/** Radio buttons for a question that is named elsewhere. */
export function ChoiceList<Value extends string>(props: ChoiceListProps<Value>) {
  const { id, value, errorId, inputRef } = props
  return (
    <RadioGroup
      aria-labelledby={props.labelledBy}
      aria-invalid={!!errorId}
      aria-describedby={errorId}
      value={value}
      onValueChange={(chosen) => props.onChange(chosen as Value)}
      className="gap-2"
    >
      {props.options.map((option, index) => (
        <Label key={option.value} htmlFor={`${id}-${option.value}`} className="font-normal pointer-coarse:min-h-11">
          <RadioGroupItem
            ref={option.value === value || (!value && index === 0) ? inputRef : undefined}
            id={`${id}-${option.value}`}
            value={option.value}
            disabled={option.disabled}
            aria-describedby={option.disabled ? props.disabledReasonId : undefined}
          />
          {option.label}
        </Label>
      ))}
    </RadioGroup>
  )
}

type ChoicesProps<Value extends string> = Pick<
  ChoiceListProps<Value>,
  'id' | 'options' | 'value' | 'onChange' | 'inputRef'
> & { legend: ReactNode; error?: string }

/** A question answered by one of a few radio buttons, none of which is chosen for the person. */
export function Choices<Value extends string>({ legend, error, ...list }: ChoicesProps<Value>) {
  const { id } = list
  return (
    <FieldSet className="min-w-0 gap-0">
      <FieldLegend id={id} variant="label" className="mb-2">
        {legend}
      </FieldLegend>
      <ChoiceList {...list} labelledBy={id} errorId={error ? `${id}-error` : undefined} />
      {error && (
        <FieldError id={`${id}-error`} className="mt-2 flex items-start gap-1">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </FieldError>
      )}
    </FieldSet>
  )
}
