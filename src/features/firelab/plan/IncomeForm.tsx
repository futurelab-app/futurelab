import { useRef } from 'react'
import { useController, useFormContext, useWatch } from 'react-hook-form'
import type { Income, PlanDoc } from '@/domain/plan'
import { FieldLegend, FieldSet } from '@/shared/ui/field'
import { Label } from '@/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { joinNames, savingsStoppingWith } from '../services/contributionView'
import { AmountFields, NameField } from './AmountFields'
import { incomeSchema, typedIncome, type IncomeTyped } from './cashFlowForm'
import { DateRefEditor } from './DateRefEditor'
import { DELETE_BODY, ItemForm, type Closing } from './ItemForm'

const KINDS: { value: Income['kind']; label: string }[] = [
  { value: 'salary', label: 'Salary' },
  { value: 'other', label: 'Other income' },
]

const DEFAULT_GROWTH = { salary: 'planSalaryGrowth', other: 'inflation' } as const

function KindChoice({ onChange }: { onChange(from: Income['kind'], to: Income['kind']): void }) {
  const { field } = useController<IncomeTyped, 'kind'>({ name: 'kind' })

  return (
    <FieldSet className="gap-0">
      <FieldLegend id="income-kind" variant="label" className="mb-2">
        Kind
      </FieldLegend>
      <RadioGroup
        aria-labelledby="income-kind"
        value={field.value}
        onValueChange={(value) => {
          onChange(field.value, value as Income['kind'])
          field.onChange(value)
        }}
        className="flex flex-wrap gap-x-6 gap-y-2"
      >
        {KINDS.map(({ value, label }) => (
          <Label key={value} htmlFor={`income-kind-${value}`} className="font-normal pointer-coarse:min-h-11">
            <RadioGroupItem
              ref={value === field.value ? field.ref : undefined}
              id={`income-kind-${value}`}
              value={value}
            />
            {label}
          </Label>
        ))}
      </RadioGroup>
    </FieldSet>
  )
}

function Fields({ plan }: { plan: PlanDoc }) {
  const { getValues, setValue } = useFormContext<IncomeTyped>()
  const kind = useWatch<IncomeTyped, 'kind'>({ name: 'kind' })
  const chosen = useRef(false)

  // A growth nobody chose follows the kind.
  function follow(from: Income['kind'], to: Income['kind']) {
    if (chosen.current || getValues('growth') !== DEFAULT_GROWTH[from]) return
    setValue('growth', DEFAULT_GROWTH[to], { shouldDirty: true })
  }

  return (
    <>
      <NameField />
      <KindChoice onChange={follow} />
      <AmountFields
        plan={plan}
        offered={[DEFAULT_GROWTH[kind], 'custom', 'none']}
        onChoose={() => (chosen.current = true)}
      >
        <DateRefEditor plan={plan} />
      </AmountFields>
    </>
  )
}

const put = (plan: PlanDoc, income: Income): PlanDoc => ({
  ...plan,
  incomes: plan.incomes.some(({ id }) => id === income.id)
    ? plan.incomes.map((other) => (other.id === income.id ? income : other))
    : [...plan.incomes, income],
})

const remove = (plan: PlanDoc, id: string): PlanDoc => ({
  ...plan,
  incomes: plan.incomes.filter((income) => income.id !== id),
})

type IncomeFormProps = { plan: PlanDoc; income: Income | null; onClose(closing?: Closing): void }

export function IncomeForm({ plan, income, onClose }: IncomeFormProps) {
  const stopping = income ? savingsStoppingWith(plan, income.id) : []
  const warning =
    income && stopping.length
      ? `Savings that stop with ${income.name} will no longer be counted: ${joinNames(stopping)}. `
      : ''

  return (
    <ItemForm
      kind="income"
      existing={income}
      revision={plan.revision}
      schema={incomeSchema(plan, income)}
      defaultValues={typedIncome(plan, income)}
      toItem={(values, id): Income => ({
        ...values,
        id,
        ownerId: income?.ownerId ?? plan.members[0]!.id,
      })}
      put={put}
      remove={remove}
      deleteBody={warning + DELETE_BODY}
      onClose={onClose}
    >
      <Fields plan={plan} />
    </ItemForm>
  )
}
