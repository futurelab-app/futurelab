import { ChevronDown, CircleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useController, useFormState, useWatch } from 'react-hook-form'
import { toMonthIndex } from '@/domain/months'
import type { DateRef, Frequency, PlanDoc } from '@/domain/plan'
import { formatMonth } from '@/shared/format'
import { FormField } from '@/shared/inputs/FormField'
import { MonthOptions } from '@/shared/inputs/MonthOptions'
import { WholeNumberInput } from '@/shared/inputs/WholeNumberInput'
import { Button } from '@/shared/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/shared/ui/collapsible'
import { FieldError, FieldLegend, FieldSet } from '@/shared/ui/field'
import { Label } from '@/shared/ui/label'
import { NativeSelect } from '@/shared/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { choicePhrase, type DateChoice, type DateChoices } from '../services/cashFlowView'

type Key = keyof DateChoices
type Option = { at: DateRef['at']; label: string }
type Errors = Partial<Record<'month' | 'year' | 'age' | 'range', { message?: string }>>

const NOW: Option = { at: 'planStart', label: 'Now' }
const ON: Option = { at: 'month', label: 'On a date' }
const AGE: Option = { at: 'age', label: 'At an age' }
const RETIREMENT: Option = { at: 'retirement', label: 'At retirement' }
const PLAN_END: Option = { at: 'planEnd', label: 'End of plan' }

const OFFERED: Record<Key, Option[]> = {
  start: [NOW, ON, AGE, RETIREMENT],
  end: [RETIREMENT, ON, AGE, PLAN_END],
  when: [ON, AGE, RETIREMENT],
}

/** The usual choices, and the stored one if it is not among them, so that saving does not change it. */
function options(key: Key, stored: DateRef['at']): Option[] {
  const offered = OFFERED[key]
  const other = [NOW, PLAN_END].filter(({ at }) => at === stored && !offered.some((each) => each.at === at))
  return [...offered, ...other]
}

type ChoiceProps = {
  id: string
  /** The element that names the radio buttons. */
  labelledBy: string
  options: Option[]
  value: DateChoice
  errors: Errors | undefined
  disabled: boolean
  onChange(value: DateChoice): void
}

function Choice({ id, labelledBy, options, value, errors, disabled, onChange }: ChoiceProps) {
  const range = errors?.range?.message
  const rangeId = range ? `${id}-range` : undefined
  const invalid = (key: keyof Errors) => !!(errors?.[key] || range)

  return (
    <>
      <RadioGroup
        aria-labelledby={labelledBy}
        aria-describedby={rangeId}
        value={value.at}
        onValueChange={(at) => onChange({ ...value, at: at as DateRef['at'] })}
        disabled={disabled}
        className="flex flex-wrap gap-x-6 gap-y-2"
      >
        {options.map(({ at, label }) => (
          <Label key={at} htmlFor={`${id}-at-${at}`} className="font-normal pointer-coarse:min-h-11">
            <RadioGroupItem id={`${id}-at-${at}`} value={at} />
            {label}
          </Label>
        ))}
      </RadioGroup>
      {value.at === 'month' && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] items-start gap-4">
          <FormField id={`${id}-month`} label="Month" error={errors?.month?.message} describedBy={rangeId}>
            {(ids) => (
              <NativeSelect
                className="w-full"
                {...ids}
                aria-invalid={invalid('month')}
                value={value.month}
                disabled={disabled}
                onChange={(event) => onChange({ ...value, month: event.target.value })}
              >
                <MonthOptions />
              </NativeSelect>
            )}
          </FormField>
          <FormField id={`${id}-year`} label="Year" error={errors?.year?.message} describedBy={rangeId}>
            {(ids) => (
              <WholeNumberInput
                {...ids}
                aria-invalid={invalid('year')}
                value={value.year}
                disabled={disabled}
                onChange={(year) => onChange({ ...value, year })}
              />
            )}
          </FormField>
        </div>
      )}
      {value.at === 'age' && (
        <FormField id={`${id}-age`} label="Age" error={errors?.age?.message} describedBy={rangeId}>
          {(ids) => (
            <WholeNumberInput
              {...ids}
              aria-invalid={invalid('age')}
              value={value.age}
              disabled={disabled}
              onChange={(age) => onChange({ ...value, age })}
            />
          )}
        </FormField>
      )}
      {range && (
        <FieldError id={rangeId} className="flex items-start gap-1">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {range}
        </FieldError>
      )}
    </>
  )
}

/** The first thing to correct: a field with an error, or the chosen radio button of a choice without fields. */
function firstWrong(box: HTMLElement | null): HTMLElement | null | undefined {
  const group = box?.querySelector('[data-wrong]')
  return (
    group?.querySelector<HTMLElement>('input[aria-invalid="true"]:not([type="radio"]), select[aria-invalid="true"]') ??
    group?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
  )
}

/** When an item starts and ends, read as a phrase that opens to the choices. */
export function DateRefEditor({ plan }: { plan: PlanDoc }) {
  const { field, fieldState } = useController<{ dates: DateChoices }, 'dates'>({ name: 'dates' })
  const frequency = useWatch<{ frequency: Frequency }, 'frequency'>({ name: 'frequency' })
  const { submitCount, isSubmitting } = useFormState()
  const [stored] = useState(() => field.value)
  const [open, setOpen] = useState(false)
  const [submitted, setSubmitted] = useState(submitCount)
  // Counts the form's requests to focus this field, which it makes when the first error is here.
  const [requests, setRequests] = useState(0)
  const answered = useRef(0)
  const box = useRef<HTMLDivElement>(null)

  const dates = field.value
  const once = frequency === 'once'
  const errors = fieldState.error as unknown as Partial<Record<Key, Errors>> | undefined
  const shown: Key[] = once ? ['when'] : ['start', 'end']
  const wrong = shown.some((key) => errors?.[key])

  // Each Save that finds an error here opens the editor, also one the person has closed again.
  if (submitCount !== submitted) {
    setSubmitted(submitCount)
    if (wrong) setOpen(true)
  }

  const { ref } = field
  useEffect(() => {
    ref({
      focus: () => {
        setOpen(true)
        setRequests((count) => count + 1)
      },
    })
  }, [ref])

  // Once the choices are in the page and can be used again.
  useEffect(() => {
    if (answered.current === requests || isSubmitting) return
    const target = firstWrong(box.current)
    if (!target) return
    answered.current = requests
    target.focus()
  })

  const choice = (key: Key, labelledBy: string) => (
    <Choice
      id={`dates-${key}`}
      labelledBy={labelledBy}
      options={options(key, stored[key].at)}
      value={dates[key]}
      errors={errors?.[key]}
      disabled={isSubmitting}
      onChange={(value) => field.onChange({ ...dates, [key]: value })}
    />
  )

  return (
    <FieldSet className="min-w-0 gap-0">
      <FieldLegend id="dates-legend" variant="label" className="mb-2">
        {once ? 'When' : 'Start and end'}
      </FieldLegend>
      <Collapsible ref={box} open={open} onOpenChange={setOpen} disabled={isSubmitting} className="flex flex-col gap-4">
        <CollapsibleTrigger
          render={<Button variant="outline" disabled={isSubmitting} focusableWhenDisabled />}
          className="h-auto min-h-9 justify-between gap-2 py-2 text-left whitespace-normal"
        >
          {choicePhrase(plan, frequency, dates)}
          <ChevronDown aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-4">
          {once ? (
            <div data-wrong={errors?.when ? '' : undefined} className="flex flex-col gap-2">
              {choice('when', 'dates-legend')}
            </div>
          ) : (
            <>
              {(['start', 'end'] as const).map((key) => (
                <FieldSet key={key} className="min-w-0 gap-2" data-wrong={errors?.[key] ? '' : undefined}>
                  <FieldLegend id={`dates-${key}-legend`} variant="label" className="mb-2">
                    {key === 'start' ? 'Start' : 'End'}
                  </FieldLegend>
                  {choice(key, `dates-${key}-legend`)}
                </FieldSet>
              ))}
              <p className="text-sm text-muted-foreground">
                Payments stop before the end month. 'Now' means {formatMonth(toMonthIndex(plan.startMonth))}, when the
                plan starts.
              </p>
            </>
          )}
        </CollapsibleContent>
      </Collapsible>
    </FieldSet>
  )
}
