import { CircleAlert } from 'lucide-react'
import { useController, useWatch } from 'react-hook-form'
import {
  FEE_LIMITS,
  NAME_LIMIT,
  openingBalanceCents,
  RETURN_LIMITS,
  type Account,
  type PlanDoc,
  type Sourced,
} from '@/domain/plan'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { parseMoney, parsePercent } from '@/shared/parse'
import { FieldError, FieldLegend, FieldSet } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { DELETE_REASON_ID, ItemForm, type Closing } from './ItemForm'

const TYPES: { value: Account['type']; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'investment', label: 'Investment' },
]

/** A rate that may be left blank, which stores none so that the account follows the plan. */
function optionalRate(field: string, limits: { min: number; max: number }) {
  return z.string().transform((text, context) => {
    if (!text.trim()) return null
    const parsed = parsePercent(text, limits.min, limits.max)
    if (parsed.ok) return parsed.value
    context.addIssue({ code: 'custom', message: percentError(field, parsed.error, limits) })
    return z.NEVER
  })
}

const accountSchema = z.object({
  type: z.enum(['cash', 'investment']),
  name: z.string().trim().min(1, 'Enter name.').max(NAME_LIMIT, `Use ${NAME_LIMIT} characters or fewer.`),
  balance: z.string().transform((text, context) => {
    const parsed = parseMoney(text)
    if (parsed.ok) return parsed.value
    context.addIssue({ code: 'custom', message: moneyError('balance', parsed.error) })
    return z.NEVER
  }),
  annualReturn: optionalRate('return', RETURN_LIMITS),
  annualFee: optionalRate('fee', FEE_LIMITS),
})

const NEEDS_CASH = 'Your plan needs one cash account to hold unspent income.'

const neededCashSchema = accountSchema.refine(({ type }) => type === 'cash', { path: ['type'], message: NEEDS_CASH })

type Typed = z.input<typeof accountSchema>

const rateText = (rate: number | null) => (rate === null ? '' : formatRate(rate))

function typed(account: Account | null): Typed {
  if (!account) return { type: 'cash', name: '', balance: '', annualReturn: '', annualFee: '' }
  return {
    type: account.type,
    name: account.name,
    balance: formatAmount(openingBalanceCents(account)),
    annualReturn: rateText(account.annualReturn),
    annualFee: rateText(account.annualFee),
  }
}

function put(plan: PlanDoc, account: Account): PlanDoc {
  const known = plan.accounts.some(({ id }) => id === account.id)
  return {
    ...plan,
    accounts: known
      ? plan.accounts.map((other) => (other.id === account.id ? account : other))
      : [...plan.accounts, account],
  }
}

const remove = (plan: PlanDoc, id: string): PlanDoc => ({
  ...plan,
  accounts: plan.accounts.filter((account) => account.id !== id),
})

function TypeChoice({ cashOnly }: { cashOnly: boolean }) {
  const { field, fieldState } = useController<Typed, 'type'>({ name: 'type' })
  const error = fieldState.error?.message

  return (
    <FieldSet className="gap-0">
      <FieldLegend id="account-type" variant="label" className="mb-2">
        Type
      </FieldLegend>
      <RadioGroup
        aria-labelledby="account-type"
        aria-describedby={error ? 'account-type-error' : undefined}
        value={field.value}
        onValueChange={field.onChange}
        className="flex flex-wrap gap-x-6 gap-y-2"
      >
        {TYPES.map(({ value, label }) => {
          const locked = cashOnly && value !== 'cash'
          return (
            <Label key={value} htmlFor={`account-type-${value}`} className="font-normal pointer-coarse:min-h-11">
              <RadioGroupItem
                ref={value === field.value ? field.ref : undefined}
                id={`account-type-${value}`}
                value={value}
                disabled={locked}
                aria-describedby={locked ? DELETE_REASON_ID : undefined}
              />
              {label}
            </Label>
          )
        })}
      </RadioGroup>
      {error && (
        <FieldError id="account-type-error" className="flex items-start gap-1">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </FieldError>
      )}
    </FieldSet>
  )
}

function Name() {
  const { field, fieldState } = useController<Typed, 'name'>({ name: 'name' })

  return (
    <FormField id="account-name" label="Name" error={fieldState.error?.message}>
      {(ids) => <Input type="text" autoComplete="off" maxLength={NAME_LIMIT} {...field} {...ids} />}
    </FormField>
  )
}

function Balance() {
  const { field, fieldState } = useController<Typed, 'balance'>({ name: 'balance' })

  return (
    <FormField id="account-balance" label="Balance" error={fieldState.error?.message}>
      {(ids) => <MoneyInput {...field} {...ids} />}
    </FormField>
  )
}

const NO_FEE: Sourced<number> = { value: 0, source: 'default' }

type RateProps = {
  name: 'annualReturn' | 'annualFee'
  label: string
  /** What a blank field stands for. */
  assumed: Sourced<number>
}

function Rate({ name, label, assumed }: RateProps) {
  const { field, fieldState } = useController<Typed, RateProps['name']>({ name })

  return (
    <FormField
      id={`account-${name}`}
      label={label}
      helper={`Leave blank to use ${formatRate(assumed.value)}% (${assumed.source === 'default' ? 'default' : 'from your assumptions'}).`}
      error={fieldState.error?.message}
    >
      {(ids) => <PercentInput {...field} {...ids} />}
    </FormField>
  )
}

function Fields({ plan, cashOnly }: { plan: PlanDoc; cashOnly: boolean }) {
  const type = useWatch<Typed, 'type'>({ name: 'type' })
  const { cashReturn, investmentReturn, investmentFee } = plan.assumptions
  const cash = type === 'cash'

  return (
    <>
      <TypeChoice cashOnly={cashOnly} />
      <Name />
      <Balance />
      <Rate name="annualReturn" label="Yearly return" assumed={cash ? cashReturn : investmentReturn} />
      {/* The plan's fee is for investments. A cash account pays one only if it has its own. */}
      <Rate name="annualFee" label="Yearly fee" assumed={cash ? NO_FEE : investmentFee} />
    </>
  )
}

type AccountFormProps = { plan: PlanDoc; account: Account | null; onClose(closing?: Closing): void }

export function AccountForm({ plan, account, onClose }: AccountFormProps) {
  const cash = plan.accounts.filter((each) => each.type === 'cash')
  // Unspent income needs somewhere to go, so the last cash account can neither be deleted nor become an investment.
  const needed = cash.length === 1 && cash[0]!.id === account?.id

  return (
    <ItemForm
      kind="account"
      existing={account}
      revision={plan.revision}
      schema={needed ? neededCashSchema : accountSchema}
      defaultValues={typed(account)}
      toItem={(values, id) => ({
        id,
        ownerId: account?.ownerId ?? plan.members[0]!.id,
        type: values.type,
        name: values.name,
        openingCents: values.balance,
        annualReturn: values.annualReturn,
        annualFee: values.annualFee,
      })}
      put={put}
      remove={remove}
      deleteBlockedReason={needed ? NEEDS_CASH : undefined}
      onClose={onClose}
    >
      <Fields plan={plan} cashOnly={needed} />
    </ItemForm>
  )
}
