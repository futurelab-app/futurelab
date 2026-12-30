import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useController, useForm, type Control } from 'react-hook-form'
import { ageAt, monthIndex, toMonthKey } from '@/domain/months'
import { birthYearLimits, isStartingAge, MAX_RETIREMENT_AGE, MIN_RETIREMENT_AGE } from '@/domain/plan'
import { z } from '@/domain/zod'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { birthYearError, moneyError, wholeAgeError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { MonthOptions } from '@/shared/inputs/MonthOptions'
import { parseMoney, parseWholeNumber } from '@/shared/parse'
import { Button } from '@/shared/ui/button'
import { Card } from '@/shared/ui/card'
import { FieldGroup } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { NativeSelect } from '@/shared/ui/native-select'
import { createPlanFromAnswers, currentMonth } from '../services/planning'

const money = (label: string) =>
  z.string().transform((text, context) => {
    const parsed = parseMoney(text)
    if (parsed.ok) return parsed.value
    context.addIssue({ code: 'custom', message: moneyError(label, parsed.error) })
    return z.NEVER
  })

const retirementAge = z.string().transform((text, context) => {
  const parsed = parseWholeNumber(text, MIN_RETIREMENT_AGE, MAX_RETIREMENT_AGE)
  if (parsed.ok) return parsed.value
  const message = wholeAgeError('retirement age', parsed.error, MIN_RETIREMENT_AGE, MAX_RETIREMENT_AGE)
  context.addIssue({ code: 'custom', message })
  return z.NEVER
})

function starterSchema(startMonth: number) {
  const years = birthYearLimits(startMonth)
  const yearError = birthYearError(startMonth)
  // The year stays text here, because the check of both together below reads the two again.
  const birth = z.object({
    birthMonth: z.string().min(1, 'Enter birth month.'),
    birthYear: z
      .string()
      .trim()
      .min(1, 'Enter birth year.')
      .refine((text) => parseWholeNumber(text, years.min, years.max).ok, yearError),
  })

  return z
    .object({
      ...birth.shape,
      retirementAge,
      cash: money('cash balance'),
      investments: money('investment balance'),
      income: money('yearly income'),
      spending: money('yearly spending'),
    })
    .refine(
      ({ birthMonth, birthYear }) =>
        isStartingAge(ageAt(monthIndex(Number(birthYear), Number(birthMonth)), startMonth)),
      // Checked as soon as the birth date is complete, even while other fields still have errors.
      { path: ['birthYear'], message: yearError, when: ({ value }) => birth.safeParse(value).success },
    )
}

type Schema = ReturnType<typeof starterSchema>
type Typed = z.input<Schema>
type FieldsProps = { control: Control<Typed, unknown, z.output<Schema>> }

const BLANK: Typed = {
  birthMonth: '',
  birthYear: '',
  retirementAge: '',
  cash: '',
  investments: '',
  income: '',
  spending: '',
}

function BirthMonth({ control }: FieldsProps) {
  // The year's error depends on the month, so a new month checks the year again.
  const { field, fieldState } = useController({ control, name: 'birthMonth', rules: { deps: ['birthYear'] } })

  return (
    <FormField id={field.name} label="Birth month" error={fieldState.error?.message}>
      {(ids) => (
        <NativeSelect className="w-full" {...ids} {...field}>
          <MonthOptions />
        </NativeSelect>
      )}
    </FormField>
  )
}

function WholeNumber({ control, name, label }: FieldsProps & { name: 'birthYear' | 'retirementAge'; label: string }) {
  const { field, fieldState } = useController({ control, name })

  return (
    <FormField id={name} label={label} error={fieldState.error?.message}>
      {(ids) => <Input type="text" inputMode="numeric" autoComplete="off" {...ids} {...field} />}
    </FormField>
  )
}

type AmountProps = FieldsProps & {
  name: 'cash' | 'investments' | 'income' | 'spending'
  label: string
  helper?: string
}

function Amount({ control, name, label, helper }: AmountProps) {
  const { field, fieldState } = useController({ control, name })

  return (
    <FormField id={name} label={label} helper={helper} error={fieldState.error?.message}>
      {(ids) => <MoneyInput {...ids} {...field} />}
    </FormField>
  )
}

function AboutYou({ control }: FieldsProps) {
  return (
    <FieldGroup className="gap-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] items-start gap-4">
        <BirthMonth control={control} />
        <WholeNumber control={control} name="birthYear" label="Birth year" />
      </div>
      <WholeNumber control={control} name="retirementAge" label="Retirement age" />
    </FieldGroup>
  )
}

function Balances({ control }: FieldsProps) {
  return (
    <FieldGroup className="gap-4">
      <Amount control={control} name="cash" label="Cash balance" />
      <Amount control={control} name="investments" label="Investment balance" />
    </FieldGroup>
  )
}

function YearlyAmounts({ control }: FieldsProps) {
  return (
    <FieldGroup className="gap-4">
      <Amount
        control={control}
        name="income"
        label="Yearly income before tax"
        helper="Taxes are not modeled yet, so results look better than real life."
      />
      <Amount control={control} name="spending" label="Yearly spending" helper="Do not include taxes." />
    </FieldGroup>
  )
}

// The form's sections, in order. A later question joins one of them or adds its own.
const GROUPS = [
  { key: 'about', Fields: AboutYou },
  { key: 'balances', Fields: Balances },
  { key: 'yearly', Fields: YearlyAmounts },
]

export function StarterForm({ onCreated }: { onCreated: () => void }) {
  const [schema] = useState(() => starterSchema(currentMonth()))
  const [failed, setFailed] = useState(false)
  const {
    control,
    handleSubmit,
    getValues,
    setFocus,
    formState: { isSubmitting, isDirty },
  } = useForm({ resolver: zodResolver(schema), defaultValues: BLANK })

  // Any filled field is an unsaved entry. Creating the plan removes this form, which ends it.
  useDraft(isDirty, () => {
    const filled = Object.entries(getValues()).find(([, value]) => value !== '')
    if (filled) setFocus(filled[0] as keyof Typed)
  })

  const save = handleSubmit(async (values) => {
    setFailed(false)
    const { ok } = await createPlanFromAnswers({
      birthMonth: toMonthKey(monthIndex(Number(values.birthYear), Number(values.birthMonth))),
      retirementAge: values.retirementAge,
      cashCents: values.cash,
      investmentCents: values.investments,
      yearlyIncomeCents: values.income,
      yearlySpendingCents: values.spending,
    })
    setFailed(!ok)
    if (ok) onCreated()
  })

  return (
    <Card className="mx-auto mt-16 mb-16 max-w-120 gap-4 p-4 text-base sm:p-6">
      <h2 className="text-display wrap-anywhere">Start with made-up numbers</h2>
      <p>Six answers are enough for a first projection. You can change everything later.</p>
      <form noValidate onSubmit={save} className="flex flex-col gap-4">
        {GROUPS.map(({ key, Fields }) => (
          <Fields key={key} control={control} />
        ))}
        {failed && (
          <ErrorNotice>
            Your plan was not saved. Free up device storage or check that site storage is allowed, then try again.
          </ErrorNotice>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating your plan…' : 'Show my projection'}
        </Button>
      </form>
    </Card>
  )
}
