import { zodResolver } from '@hookform/resolvers/zod'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useController, useForm, type Control } from 'react-hook-form'
import { ageAt, monthIndex, toMonthKey } from '@/domain/months'
import { birthYearLimits, isStartingAge, MAX_RETIREMENT_AGE, MIN_RETIREMENT_AGE, type PlanDoc } from '@/domain/plan'
import { z } from '@/domain/zod'
import { AboutYourData } from '@/shared/AboutYourData'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { birthYearError, moneyError, wholeAgeError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { MonthOptions } from '@/shared/inputs/MonthOptions'
import { parseMoney, parseWholeNumber } from '@/shared/parse'
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert'
import { Button } from '@/shared/ui/button'
import { Card } from '@/shared/ui/card'
import { FieldGroup } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { NativeSelect } from '@/shared/ui/native-select'
import { replaceCurrentPlan, useReadOnly } from '../services/planEditor'
import { createPlanFromAnswers, currentMonth, planFromAnswers } from '../services/planning'
import { announceReplacement, HELD, heldBack } from '../services/replacement'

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

/** How far this tab is with creating the plan. */
export type Creation = 'none' | 'running' | 'created'

// Nothing can be saved any more. The text stays readable and can be copied.
const Locked = createContext(false)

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
  const readOnly = useContext(Locked)

  return (
    <FormField id={name} label={label} error={fieldState.error?.message}>
      {(ids) => <Input type="text" inputMode="numeric" autoComplete="off" readOnly={readOnly} {...ids} {...field} />}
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
  const readOnly = useContext(Locked)

  return (
    <FormField id={name} label={label} helper={helper} error={fieldState.error?.message}>
      {(ids) => <MoneyInput readOnly={readOnly} {...ids} {...field} />}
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

type Props = {
  /** Another tab created a plan while this form was being filled. */
  createdElsewhere?: boolean
  onCreation?(state: Creation): void
  /** Other ways to begin, shown under the form. */
  actions?: ReactNode
  /** Set when the questions are open over a plan, which stays until they are finished. */
  over?: { plan: PlanDoc; onKeep(): void }
}

const NOT_SAVED =
  'Your plan was not saved. Free up device storage or check that site storage is allowed, then try again.'

/** Why a press saved nothing. */
type Problem = 'failed' | 'elsewhere' | 'conflict'

const NOT_REPLACED: Record<Problem, string> = {
  failed: 'Your plan was not replaced. Free up device storage, then try again. Your current plan is unchanged.',
  elsewhere: HELD.elsewhere,
  conflict: 'This plan changed in another tab. Your answers are still here.',
}

export function StarterForm({ createdElsewhere = false, onCreation, actions, over }: Props) {
  const locked = useReadOnly() || createdElsewhere
  const [schema] = useState(() => starterSchema(currentMonth()))
  const [problem, setProblem] = useState<Problem | null>(null)
  // The plan as it was when the questions opened over it, and as a refused replacement found it.
  const [looked] = useState(over?.plan)
  const [newer, setNewer] = useState<PlanDoc | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const opened = !!over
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

  // Opened from a dialog, which leaves nothing focused.
  useEffect(() => {
    if (!opened) return
    window.scrollTo(0, 0)
    title.current?.focus()
  }, [opened])

  const answers = (values: z.output<Schema>) => ({
    birthMonth: toMonthKey(monthIndex(Number(values.birthYear), Number(values.birthMonth))),
    retirementAge: values.retirementAge,
    cashCents: values.cash,
    investmentCents: values.investments,
    yearlyIncomeCents: values.income,
    yearlySpendingCents: values.spending,
  })

  async function create(values: z.output<Schema>) {
    onCreation?.('running')
    const { ok } = await createPlanFromAnswers(answers(values))
    setProblem(ok ? null : 'failed')
    onCreation?.(ok ? 'created' : 'none')
  }

  async function replace(values: z.output<Schema>, previous: PlanDoc) {
    // The answers typed here are what the person is choosing, so only another tab's entries hold it back.
    if (await heldBack(true)) return setProblem('elsewhere')
    const { id, revision } = previous
    const options = { reason: 'startOver', expected: { id, revision } } as const
    const result = await replaceCurrentPlan(planFromAnswers(answers(values)), options)
    if (result.ok) {
      const text = 'Your new plan is ready. The old one is kept under Earlier versions.'
      return announceReplacement(previous, result.plan, { text, label: 'Undo' })
    }
    if (result.reason === 'conflict') setNewer(result.latest)
    setProblem(result.reason === 'conflict' ? 'conflict' : 'failed')
  }

  /** With `latest`, the person has said to replace a version that they were told of. */
  const submit = (latest?: PlanDoc) =>
    handleSubmit(async (values) => {
      if (locked) return
      setProblem(null)
      const previous = latest ?? looked
      await (previous ? replace(values, previous) : create(values))
    })

  return (
    <Card className="mx-auto mt-16 mb-16 max-w-120 gap-4 p-4 text-base sm:p-6">
      <h2 ref={title} tabIndex={over ? -1 : undefined} className="text-display wrap-anywhere">
        Start your plan
      </h2>
      {over && <p>Your current plan stays until you finish.</p>}
      <p>Six answers are enough for a first projection. You can change everything later.</p>
      {createdElsewhere && (
        <Alert>
          <AlertTitle>A plan was created in another tab</AlertTitle>
          <AlertDescription>
            What you typed here can't be saved. Copy what you need, then reload to see that plan.
          </AlertDescription>
          <Button variant="outline" className="mt-2 justify-self-start" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </Alert>
      )}
      <AboutYourData level="h3" />
      <form noValidate onSubmit={submit()} className="flex flex-col gap-4">
        <Locked value={locked}>
          {GROUPS.map(({ key, Fields }) => (
            <Fields key={key} control={control} />
          ))}
        </Locked>
        {problem && !locked && <ErrorNotice>{over ? NOT_REPLACED[problem] : NOT_SAVED}</ErrorNotice>}
        {problem === 'conflict' && newer && !locked && (
          <Button type="button" variant="outline" onClick={() => void submit(newer)()} disabled={isSubmitting}>
            Replace the latest version
          </Button>
        )}
        <Button type="submit" disabled={isSubmitting || locked}>
          {isSubmitting ? 'Creating your plan…' : 'Show my projection'}
        </Button>
        {over && (
          <Button
            type="button"
            variant="outline"
            onClick={() => (isDirty ? setDiscarding(true) : over.onKeep())}
            disabled={isSubmitting}
          >
            Keep my current plan
          </Button>
        )}
      </form>
      {!over && actions}
      {over && (
        <ConfirmDialog
          open={discarding}
          title="Discard your changes?"
          body="What you typed in the first questions has not been saved."
          confirmLabel="Discard changes"
          cancelLabel="Keep editing"
          onConfirm={over.onKeep}
          onCancel={() => setDiscarding(false)}
        />
      )}
    </Card>
  )
}
