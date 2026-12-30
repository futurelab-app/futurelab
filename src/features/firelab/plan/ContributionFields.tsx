import { CircleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useController, useFormContext, useWatch } from 'react-hook-form'
import { ACCOUNT_TYPE_IDS, accountType, type AccountType, type AccountTypeId } from '@/domain/accountTypes'
import type { Account, Income, PlanDoc } from '@/domain/plan'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { FieldError, FieldLegend, FieldSet } from '@/shared/ui/field'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'
import { echoLine, lostIncome, savingOf, splitHelpers } from '../services/contributionView'
import { ChoiceList, Choices } from './Choices'
import {
  draftAccount,
  draftPlan,
  dropsPaySaving,
  NEVER,
  readSaving,
  receivesPay,
  salaries,
  sourceOf,
  type SavingTyped,
  type WithSaving,
} from './contributionForm'

const isTypeId = (text: string): text is AccountTypeId => (ACCOUNT_TYPE_IDS as string[]).includes(text)

const NO_SALARY = 'saving-no-salary'

type TextName = 'saving.share' | 'saving.amount' | 'saving.rate' | 'saving.matchRate' | 'saving.upToShare'

type TextProps = { name: TextName; label: string; helper?: string; money?: boolean }

function Text({ name, label, helper, money }: TextProps) {
  const { field, fieldState } = useController<WithSaving, TextName>({ name })

  return (
    <FormField id={name.replace('.', '-')} label={label} helper={helper} error={fieldState.error?.message}>
      {(ids) =>
        money ? (
          <MoneyInput {...field} {...ids} />
        ) : (
          <PercentInput {...field} {...ids} signed={name === 'saving.rate'} />
        )
      }
    </FormField>
  )
}

type PickName = 'saving.salary' | 'saving.stops' | 'saving.frequency'

type PickProps = {
  name: PickName
  label: string
  helper?: string
  options: { value: string; label: string }[]
  /** What stands for a value that is none of the options. */
  blank?: string
}

function Pick({ name, label, helper, options, blank }: PickProps) {
  const { field, fieldState } = useController<WithSaving, PickName>({ name })
  const chosen = options.some(({ value }) => value === field.value)

  return (
    <FormField id={name.replace('.', '-')} label={label} helper={helper} error={fieldState.error?.message}>
      {(ids) => (
        <NativeSelect className="w-full" {...ids} {...field} value={chosen ? field.value : ''}>
          {!chosen && blank && <NativeSelectOption value="">{blank}</NativeSelectOption>}
          {options.map(({ value, label }) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
}

const FREQUENCIES = [
  { value: 'monthly', label: 'Per month' },
  { value: 'yearly', label: 'Per year' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every two weeks' },
]

const GROWTH: { value: SavingTyped['growth']; label: string }[] = [
  { value: 'inflation', label: 'Follow inflation' },
  { value: 'custom', label: 'Custom rate' },
  { value: 'none', label: 'Stays the same' },
]

function Growth() {
  const { field } = useController<WithSaving, 'saving.growth'>({ name: 'saving.growth' })

  return (
    <>
      <Choices
        id="saving-growth"
        legend="Yearly growth"
        options={GROWTH}
        value={field.value}
        onChange={field.onChange}
        inputRef={field.ref}
      />
      {field.value === 'custom' && <Text name="saving.rate" label="Growth rate per year" />}
    </>
  )
}

function Source({ from, hasSalary }: { from: 'paycheck' | 'leftover'; hasSalary: boolean }) {
  const { field } = useController<WithSaving, 'saving.from'>({ name: 'saving.from' })

  return (
    <ChoiceList
      id="saving-from"
      labelledBy="saving-legend"
      disabledReasonId={NO_SALARY}
      value={from}
      options={[
        { value: 'paycheck', label: 'Out of my paycheck', disabled: !hasSalary },
        { value: 'leftover', label: 'From what is left after spending' },
      ]}
      onChange={field.onChange}
      inputRef={field.ref}
    />
  )
}

const named = ({ id, name }: Income) => ({ value: id, label: name })

type FieldsProps = { plan: PlanDoc; account: Account | null }

/** What is added to the account, and what an employer adds. */
export function ContributionFields({ plan, account }: FieldsProps) {
  const { field: how, fieldState: howState } = useController<WithSaving, 'saving.how'>({ name: 'saving.how' })
  const [type, name] = useWatch<WithSaving, ['type', 'name']>({ name: ['type', 'name'] })
  const saving = useWatch<WithSaving, 'saving'>({ name: 'saving' })
  const { getValues, setValue } = useFormContext<WithSaving>()

  const stored = account && savingOf(plan, account.id)
  const chosen: AccountType | null = isTypeId(type) ? accountType(type) : null
  const dropped = !!stored && !!chosen && dropsPaySaving(stored, chosen)
  const before = useRef<SavingTyped['how'] | null>(null)

  // A type that takes nothing from pay starts from no saving, and going back brings the answer back.
  useEffect(() => {
    if (dropped) {
      before.current = getValues('saving.how')
      setValue('saving.how', 'nothing', { shouldDirty: true })
    } else if (before.current) {
      if (getValues('saving.how') === 'nothing') setValue('saving.how', before.current, { shouldDirty: true })
      before.current = null
    }
  }, [dropped, getValues, setValue])

  if (!chosen) return null

  const draft = draftAccount(plan, account, chosen.id, name)
  const receives = receivesPay(plan, draft)
  const paid = salaries(plan, stored)
  const hasSalary = paid.length > 0
  const from = sourceOf(chosen, saving.from, hasSalary)
  const percent = saving.how === 'percent'
  const fromPay = percent || from === 'paycheck'
  const answerable = !fromPay || hasSalary
  const lost = !!stored && lostIncome(plan, stored)
  const asked = !receives && saving.how !== 'nothing'
  const matched = asked && answerable && from === 'paycheck' && chosen.matchOffered
  const losesMatch = !!stored?.match && !chosen.matchOffered

  const read = asked ? readSaving(saving, { plan, type: chosen, stored }) : null
  const next = read?.saving ? draftPlan(plan, draft, read.saving) : null
  // These follow what is typed, so they are read from the plan as it would be.
  const shared = next ? splitHelpers(next, draft.id) : []
  const echo = next && !read!.problems.length ? echoLine(next, draft.id) : null

  return (
    <>
      <FieldSet className="min-w-0 gap-4">
        <FieldLegend id="saving-legend" variant="label" className="mb-2">
          What you add
        </FieldLegend>
        {receives ? (
          <p className="text-sm text-muted-foreground">Your pay arrives here, so there is nothing to add.</p>
        ) : (
          <>
            <ChoiceList
              id="saving-how"
              labelledBy="saving-legend"
              disabledReasonId={NO_SALARY}
              value={saving.how}
              options={[
                { value: 'nothing', label: 'Nothing' },
                { value: 'percent', label: 'A percent of salary', disabled: !hasSalary },
                { value: 'amount', label: 'A set amount', disabled: !hasSalary && from === 'paycheck' },
              ]}
              onChange={how.onChange}
              inputRef={how.ref}
            />
            {howState.error ? (
              <FieldError id={NO_SALARY} className="flex items-start gap-1">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {howState.error.message}
              </FieldError>
            ) : (
              !hasSalary && (
                <p id={NO_SALARY} className="text-sm text-muted-foreground">
                  Add a salary under Income first.
                </p>
              )
            )}
          </>
        )}
        {asked && (
          <>
            {chosen.savingsChoice && <Source from={from} hasSalary={hasSalary} />}
            <p className="text-sm text-muted-foreground">
              {from === 'paycheck'
                ? 'Comes out of your pay before spending.'
                : 'Uses only what is left after spending. It is never taken from your savings.'}
            </p>
            {answerable && (
              <>
                {percent ? (
                  <Text
                    name="saving.share"
                    label={paid.length === 1 && !lost ? `Percent of ${paid[0]!.name}` : 'Percent of salary'}
                  />
                ) : (
                  <>
                    <Text name="saving.amount" label="Amount" money />
                    <Pick name="saving.frequency" label="Frequency" options={FREQUENCIES} />
                    <Growth />
                  </>
                )}
                {fromPay && (paid.length > 1 || lost) && (
                  <Pick
                    name="saving.salary"
                    label="Which salary"
                    helper="Stops when this salary ends."
                    options={paid.map(named)}
                    blank="Choose a salary"
                  />
                )}
                {!fromPay && (
                  <Pick
                    name="saving.stops"
                    label="Stops when this income ends"
                    options={[
                      ...plan.incomes.map(named),
                      { value: NEVER, label: 'Never, as long as money is left over' },
                    ]}
                    blank="Choose an income"
                  />
                )}
              </>
            )}
            <p className="text-sm text-muted-foreground">FutureLab does not check yearly contribution limits.</p>
          </>
        )}
      </FieldSet>
      {(dropped || losesMatch) && (
        <p className="text-sm">
          {dropped
            ? 'Savings from pay and the employer match do not apply to this type. Saving removes them.'
            : 'The employer match does not apply to this type. Saving removes it.'}
        </p>
      )}
      {matched && (
        <div className="flex flex-col gap-4">
          <Text
            name="saving.matchRate"
            label="Employer match"
            helper="The part of your saving your employer adds. Matching half is 50. Leave blank for none."
          />
          {saving.matchRate.trim() && (
            <Text
              name="saving.upToShare"
              label="Up to this percent of salary (optional)"
              helper="Only your saving up to this part of your salary is matched. Leave blank for no limit."
            />
          )}
          {shared.map((text) => (
            <p key={text} className="text-sm wrap-anywhere">
              {text}
            </p>
          ))}
          <p className="text-sm text-muted-foreground">Check your plan documents. Employer plans differ.</p>
        </div>
      )}
      {echo && <p className="text-sm tabular-nums">{echo}</p>}
    </>
  )
}
