import type { ReactNode } from 'react'
import { useController, useFormContext, useFormState, useWatch } from 'react-hook-form'
import { toMonthIndex } from '@/domain/months'
import { NAME_LIMIT, type PlanDoc } from '@/domain/plan'
import { formatMonth } from '@/shared/format'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { parseMoney } from '@/shared/parse'
import { FieldLegend, FieldSet } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { monthName, otherUnitPhrase } from '../services/cashFlowView'
import type { CashFlowTyped } from './cashFlowForm'

const FREQUENCIES: { value: CashFlowTyped['frequency']; label: string }[] = [
  { value: 'monthly', label: 'Per month' },
  { value: 'yearly', label: 'Per year' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every two weeks' },
  { value: 'once', label: 'One time' },
]

const GROWTH: Record<CashFlowTyped['growth'], string> = {
  planSalaryGrowth: 'Follow plan salary growth',
  inflation: 'Follow inflation',
  planExpenseGrowth: 'Follow plan expense growth',
  custom: 'Custom rate',
  none: 'Stays the same',
}

export function NameField() {
  const { field, fieldState } = useController<CashFlowTyped, 'name'>({ name: 'name' })

  return (
    <FormField id="item-name" label="Name" error={fieldState.error?.message}>
      {(ids) => <Input type="text" autoComplete="off" maxLength={NAME_LIMIT} {...field} {...ids} />}
    </FormField>
  )
}

/** The amount, and what it is in the other unit. */
function Amount({ plan }: { plan: PlanDoc }) {
  const { field, fieldState } = useController<CashFlowTyped, 'amount'>({ name: 'amount' })
  const frequency = useWatch<CashFlowTyped, 'frequency'>({ name: 'frequency' })
  const growth = useWatch<CashFlowTyped, 'growth'>({ name: 'growth' })
  const payMonth = useWatch<CashFlowTyped, 'payMonth'>({ name: 'payMonth' })
  const parsed = parseMoney(field.value)
  const other =
    parsed.ok && parsed.value > 0
      ? otherUnitPhrase({ amountCents: parsed.value, frequency, payMonth: Number(payMonth) || null })
      : null
  // An amount that follows a rate grows from the start of the plan. Any other grows from its own start.
  const fromItsStart = growth === 'custom' || growth === 'none'

  return (
    <FormField
      id="item-amount"
      label="Amount"
      describedBy={other ? 'item-amount-other' : undefined}
      helper={
        fromItsStart
          ? 'The amount in the month it starts.'
          : `In today's dollars (${formatMonth(toMonthIndex(plan.startMonth))}).`
      }
      error={fieldState.error?.message}
    >
      {(ids) => (
        <>
          <MoneyInput {...field} {...ids} />
          {other && (
            <p id="item-amount-other" className="text-sm tabular-nums">
              {other}
            </p>
          )}
        </>
      )}
    </FormField>
  )
}

function PayMonth() {
  const { field } = useController<CashFlowTyped, 'payMonth'>({ name: 'payMonth' })

  return (
    <FormField
      id="item-pay-month"
      label="When in the year"
      helper="Pick a month for a bonus, property tax or yearly insurance."
    >
      {(ids) => (
        <NativeSelect className="w-full" {...ids} {...field}>
          <NativeSelectOption value="">Spread evenly across 12 months</NativeSelectOption>
          {Array.from({ length: 12 }, (_, index) => (
            <NativeSelectOption key={index} value={index + 1}>
              In {monthName(index + 1)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
}

function Frequency() {
  const { field, fieldState } = useController<CashFlowTyped, 'frequency'>({ name: 'frequency' })
  const { trigger } = useFormContext<CashFlowTyped>()
  const { isSubmitted } = useFormState()

  return (
    <>
      <FormField id="item-frequency" label="Frequency" error={fieldState.error?.message}>
        {(ids) => (
          <NativeSelect
            className="w-full"
            {...ids}
            {...field}
            onChange={(event) => {
              field.onChange(event.target.value)
              // Which dates are asked for, and checked, depends on this.
              if (isSubmitted) void trigger('dates')
            }}
          >
            {FREQUENCIES.map(({ value, label }) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </FormField>
      {field.value === 'yearly' && <PayMonth />}
    </>
  )
}

function Rate() {
  const { field, fieldState } = useController<CashFlowTyped, 'rate'>({ name: 'rate' })

  return (
    <FormField id="item-rate" label="Growth rate per year" error={fieldState.error?.message}>
      {(ids) => <PercentInput {...field} {...ids} signed />}
    </FormField>
  )
}

type GrowthProps = { offered: CashFlowTyped['growth'][]; onChoose?(): void }

/** Radio buttons, because a select would cut these words short on a narrow screen. */
function Growth({ offered, onChoose }: GrowthProps) {
  const { field } = useController<CashFlowTyped, 'growth'>({ name: 'growth' })
  // A choice that is not usually offered is still listed while it is chosen, so that saving does not change it.
  const shown = offered.includes(field.value) ? offered : [field.value, ...offered]

  return (
    <>
      <FieldSet className="min-w-0 gap-0">
        <FieldLegend id="item-growth" variant="label" className="mb-2">
          Yearly growth
        </FieldLegend>
        <RadioGroup
          aria-labelledby="item-growth"
          value={field.value}
          onValueChange={(value) => {
            onChoose?.()
            field.onChange(value)
          }}
          className="gap-2"
        >
          {shown.map((value) => (
            <Label key={value} htmlFor={`item-growth-${value}`} className="font-normal pointer-coarse:min-h-11">
              <RadioGroupItem
                ref={value === field.value ? field.ref : undefined}
                id={`item-growth-${value}`}
                value={value}
              />
              {GROWTH[value]}
            </Label>
          ))}
        </RadioGroup>
      </FieldSet>
      {field.value === 'custom' && <Rate />}
    </>
  )
}

type AmountFieldsProps = GrowthProps & {
  plan: PlanDoc
  /** The dates, which are asked between how often and how it grows. */
  children: ReactNode
}

/** How much, how often and how it grows, which income and expenses share. */
export function AmountFields({ plan, offered, onChoose, children }: AmountFieldsProps) {
  return (
    <>
      <Amount plan={plan} />
      <Frequency />
      {children}
      <Growth offered={offered} onChoose={onChoose} />
    </>
  )
}
