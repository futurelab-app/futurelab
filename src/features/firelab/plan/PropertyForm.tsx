import { useController, useWatch } from 'react-hook-form'
import { PROPERTY_KINDS } from '@/domain/debtAndProperty'
import { toMonthKey } from '@/domain/months'
import { VALUE_CHANGE_LIMITS, type PlanDoc, type Property } from '@/domain/plan'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { parseMoney, parsePercent } from '@/shared/parse'
import { currentMonth } from '../services/planning'
import { Choices } from './Choices'
import { ItemForm, type Closing } from './ItemForm'
import { readKindAndName } from './kindForm'
import { KindAndName } from './KindFields'

const CHANGES = [
  { value: 'inflation', label: 'Follows inflation' },
  { value: 'none', label: 'Stays the same' },
  { value: 'custom', label: 'Custom rate' },
]

const fields = z.object({
  kind: z.string(),
  name: z.string(),
  value: z.string(),
  change: z.string(),
  rate: z.string(),
})

/** Reports every problem at once. */
const propertySchema = fields.transform((typed, context) => {
  let refused = false
  const refuse = (field: string, message: string) => {
    refused = true
    context.addIssue({ code: 'custom', path: [field], message })
  }

  const { kind, name } = readKindAndName(typed, PROPERTY_KINDS, refuse)
  const value = parseMoney(typed.value)
  if (!value.ok) refuse('value', moneyError('value', value.error))

  let change: Property['change'] | null = null
  if (typed.change === 'inflation' || typed.change === 'none') change = { kind: typed.change }
  else if (typed.change === 'custom') {
    const rate = parsePercent(typed.rate, VALUE_CHANGE_LIMITS.min, VALUE_CHANGE_LIMITS.max)
    if (rate.ok) change = { kind: 'custom', rate: rate.value }
    // A blank rate is told the same as a wrong one.
    else refuse('rate', percentError('change per year', 'notANumber', VALUE_CHANGE_LIMITS))
  } else refuse('change', 'Choose how the value changes.')

  if (refused || !kind || !value.ok || !change) return z.NEVER
  return { kind, name, valueCents: value.value, change }
})

type Typed = z.input<typeof fields>

function typed(property: Property | null): Typed {
  if (!property) return { kind: '', name: '', value: '', change: '', rate: '' }
  const { change } = property
  return {
    kind: property.kind,
    name: property.name,
    value: formatAmount(property.valueCents),
    change: change.kind,
    rate: change.kind === 'custom' ? formatRate(change.rate) : '',
  }
}

function Value() {
  const { field, fieldState } = useController<Typed, 'value'>({ name: 'value' })

  return (
    <FormField id="property-value" label="Value today" error={fieldState.error?.message}>
      {(ids) => <MoneyInput {...field} {...ids} />}
    </FormField>
  )
}

function Rate() {
  const { field, fieldState } = useController<Typed, 'rate'>({ name: 'rate' })

  return (
    <FormField
      id="property-rate"
      label="Change per year"
      helper="Use a minus sign for a value that falls, such as a car."
      error={fieldState.error?.message}
    >
      {(ids) => <PercentInput {...field} {...ids} signed />}
    </FormField>
  )
}

function Change() {
  const { field, fieldState } = useController<Typed, 'change'>({ name: 'change' })
  const change = useWatch<Typed, 'change'>({ name: 'change' })

  return (
    <>
      <Choices
        id="property-change"
        legend="How the value changes"
        options={CHANGES}
        value={field.value}
        onChange={field.onChange}
        error={fieldState.error?.message}
        inputRef={field.ref}
      />
      {change === 'custom' && <Rate />}
    </>
  )
}

const put = (plan: PlanDoc, property: Property): PlanDoc => ({
  ...plan,
  properties: plan.properties.some(({ id }) => id === property.id)
    ? plan.properties.map((other) => (other.id === property.id ? property : other))
    : [...plan.properties, property],
})

const remove = (plan: PlanDoc, id: string): PlanDoc => ({
  ...plan,
  properties: plan.properties.filter((property) => property.id !== id),
})

type PropertyFormProps = { plan: PlanDoc; property: Property | null; onClose(closing?: Closing): void }

export function PropertyForm({ plan, property, onClose }: PropertyFormProps) {
  return (
    <ItemForm
      kind="property"
      existing={property}
      revision={plan.revision}
      schema={propertySchema}
      defaultValues={typed(property)}
      toItem={(values, id): Property => ({
        ...values,
        id,
        ownerId: property?.ownerId ?? plan.members[0]!.id,
        balanceMonth: property?.valueCents === values.valueCents ? property.balanceMonth : toMonthKey(currentMonth()),
      })}
      put={put}
      remove={remove}
      deleteBody="Your net worth and projection update right away. This can't be undone."
      onClose={onClose}
    >
      <KindAndName id="property" kinds={PROPERTY_KINDS} follows={!property} />
      <Value />
      <Change />
    </ItemForm>
  )
}
