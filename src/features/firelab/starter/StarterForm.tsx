import { zodResolver } from '@hookform/resolvers/zod'
import { CircleAlert } from 'lucide-react'
import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { ageAt, monthIndex, toMonthKey } from '@/domain/months'
import { MAX_CENTS, MAX_RETIREMENT_AGE, MIN_RETIREMENT_AGE } from '@/domain/plan'
import { z } from '@/domain/zod'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { createPlanFromAnswers, currentMonth } from '../services/planning'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// Commas must group thousands, so that "1,5" is rejected and not read as 15.
const AMOUNT = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{0,2})?$/

const money = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter ${label}.`)
    .transform((text, context) => {
      const dollars = AMOUNT.test(text) ? Number(text.replaceAll(',', '')) : null
      const error =
        dollars === null
          ? 'Enter an amount such as 5,000.'
          : dollars < 0
            ? 'Enter zero or more.'
            : dollars > MAX_CENTS / 100
              ? 'Enter an amount up to $1 trillion.'
              : null
      if (dollars !== null && error === null) return Math.round(dollars * 100)
      context.addIssue({ code: 'custom', message: error! })
      return z.NEVER
    })

const retirementAgeError = `Enter a whole age from ${MIN_RETIREMENT_AGE} to ${MAX_RETIREMENT_AGE}.`

function starterSchema(startMonth: number) {
  const startYear = Math.floor(startMonth / 12)
  const birthYearError = `Enter a birth year from ${startYear - 100} to ${startYear - 16}.`
  const birth = z.object({
    birthMonth: z.string().min(1, 'Enter birth month.'),
    birthYear: z
      .string()
      .trim()
      .min(1, 'Enter birth year.')
      .regex(/^\d{4}$/, birthYearError),
  })

  return z
    .object({
      ...birth.shape,
      retirementAge: z
        .string()
        .trim()
        .min(1, 'Enter retirement age.')
        .regex(/^\d+$/, retirementAgeError)
        .transform(Number)
        .pipe(z.number().min(MIN_RETIREMENT_AGE, retirementAgeError).max(MAX_RETIREMENT_AGE, retirementAgeError)),
      cash: money('cash balance'),
      investments: money('investment balance'),
      income: money('yearly income'),
      spending: money('yearly spending'),
    })
    .refine(
      ({ birthMonth, birthYear }) => {
        const age = ageAt(monthIndex(Number(birthYear), Number(birthMonth)), startMonth)
        return age >= 16 && age <= 100
      },
      // Checked as soon as the birth date is complete, even while other fields still have errors.
      { path: ['birthYear'], message: birthYearError, when: ({ value }) => birth.safeParse(value).success },
    )
}

type Field = 'birthMonth' | 'birthYear' | 'retirementAge' | 'cash' | 'investments' | 'income' | 'spending'

const control = 'h-9 w-full rounded-md border border-input bg-popover px-3 aria-invalid:border-destructive'

function FieldShell({
  id,
  label,
  helper,
  error,
  children,
}: {
  id: Field
  label: string
  helper?: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {helper && (
        <p id={`${id}-helper`} className="text-sm text-muted-foreground">
          {helper}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  )
}

const describe = (id: Field, helper?: string, error?: string) => ({
  id,
  'aria-invalid': !!error,
  'aria-describedby': [helper && `${id}-helper`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
})

export function StarterForm() {
  const [schema] = useState(() => starterSchema(currentMonth()))
  const [failed, setFailed] = useState(false)
  const {
    register,
    handleSubmit,
    getValues,
    setFocus,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      birthMonth: '',
      birthYear: '',
      retirementAge: '',
      cash: '',
      investments: '',
      income: '',
      spending: '',
    },
  })

  // Any filled field is an unsaved entry. Creating the plan removes this form, which ends it.
  useDraft(isDirty, () => {
    const filled = Object.entries(getValues()).find(([, value]) => value !== '')
    if (filled) setFocus(filled[0] as Field)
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
  })

  const text = (
    id: Field,
    label: string,
    { helper, ...input }: InputHTMLAttributes<HTMLInputElement> & { helper?: string } = {},
  ) => (
    <FieldShell id={id} label={label} helper={helper} error={errors[id]?.message}>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={control}
        {...input}
        {...describe(id, helper, errors[id]?.message)}
        {...register(id)}
      />
    </FieldShell>
  )

  return (
    <form noValidate onSubmit={save} className="mx-auto mt-16 mb-16 flex max-w-120 flex-col gap-4">
      <h2 className="text-display">Start with made-up numbers</h2>
      <p>Six answers are enough for a first projection. You can change everything later.</p>
      <div className="grid grid-cols-2 items-start gap-4">
        <FieldShell id="birthMonth" label="Birth month" error={errors.birthMonth?.message}>
          <select
            className={control}
            {...describe('birthMonth', undefined, errors.birthMonth?.message)}
            {...register('birthMonth')}
          >
            <option value="">Month</option>
            {MONTHS.map((month, index) => (
              <option key={month} value={index + 1}>
                {month}
              </option>
            ))}
          </select>
        </FieldShell>
        {text('birthYear', 'Birth year', { inputMode: 'numeric' })}
      </div>
      {text('retirementAge', 'Retirement age', { inputMode: 'numeric' })}
      {text('cash', 'Cash balance')}
      {text('investments', 'Investment balance')}
      {text('income', 'Yearly income before tax', {
        helper: 'Taxes are not modeled yet, so results look better than real life.',
      })}
      {text('spending', 'Yearly spending', { helper: 'Do not include taxes.' })}
      {failed && (
        <ErrorNotice>
          Your plan was not saved. Free up device storage or check that site storage is allowed, then try again.
        </ErrorNotice>
      )}
      <button
        type="submit"
        disabled={isSubmitting}
        className="h-9 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
      >
        {isSubmitting ? 'Creating your plan…' : 'Show my projection'}
      </button>
    </form>
  )
}
