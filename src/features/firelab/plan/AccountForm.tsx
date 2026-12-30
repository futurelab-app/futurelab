import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useController, useFormContext, useFormState, useWatch } from 'react-hook-form'
import { ACCOUNT_TYPE_IDS, accountType, isCash, type AccountTypeId } from '@/domain/accountTypes'
import { toMonthKey } from '@/domain/months'
import {
  FEE_LIMITS,
  NAME_LIMIT,
  openingBalanceCents,
  RETURN_LIMITS,
  type Account,
  type Contribution,
  type PlanDoc,
  type Sourced,
} from '@/domain/plan'
import { dropsLeftOver, putAccount, putContribution, receivingAccount, removeAccount } from '@/domain/planEdits'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { parseMoney, parsePercent } from '@/shared/parse'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/shared/ui/collapsible'
import { Input } from '@/shared/ui/input'
import { savingOf } from '../services/contributionView'
import { currentMonth } from '../services/planning'
import { ContributionFields } from './ContributionFields'
import { draftAccount, dropsPaySaving, readSaving, receivesPay, savingFields, typedSaving } from './contributionForm'
import { DELETE_BODY, ItemForm, type Closing } from './ItemForm'
import { TypePicker } from './TypePicker'

const isTypeId = (text: string): text is AccountTypeId => (ACCOUNT_TYPE_IDS as string[]).includes(text)

const accountFields = z.object({
  type: z.string(),
  name: z.string(),
  balance: z.string(),
  annualReturn: z.string(),
  annualFee: z.string(),
  saving: savingFields,
})

const NEEDS_CASH = 'Your plan needs one cash account to hold unspent income.'

/**
 * Checks the whole form at once, so that every problem is reported together. `needed` says that the account is the only
 * cash account.
 */
const accountSchema = (plan: PlanDoc, account: Account | null, needed: boolean) =>
  accountFields.transform((typed, context) => {
    let refused = false
    const refuse = (path: string[], message: string) => {
      refused = true
      context.addIssue({ code: 'custom', path, message })
    }
    /** A rate that may be left blank, which stores none so that the account follows the plan. */
    const rate = (key: 'annualReturn' | 'annualFee', field: string, limits: { min: number; max: number }) => {
      if (!typed[key].trim()) return null
      const parsed = parsePercent(typed[key], limits.min, limits.max)
      if (parsed.ok) return parsed.value
      refuse([key], percentError(field, parsed.error, limits))
      return null
    }

    const type = isTypeId(typed.type) ? typed.type : null
    if (!type) refuse(['type'], 'Choose a type.')
    else if (needed && !isCash({ type })) refuse(['type'], 'Your plan needs one cash account to receive your income.')
    const name = typed.name.trim()
    if (!name) refuse(['name'], 'Enter name.')
    else if (name.length > NAME_LIMIT) refuse(['name'], `Use ${NAME_LIMIT} characters or fewer.`)
    const balance = parseMoney(typed.balance)
    if (!balance.ok) refuse(['balance'], moneyError('balance', balance.error))
    const annualReturn = rate('annualReturn', 'return', RETURN_LIMITS)
    const annualFee = rate('annualFee', 'fee', FEE_LIMITS)

    // Undefined leaves the stored saving as it is, where the form does not ask about one.
    let saving: Contribution | null | undefined
    if (type) {
      const stored = account && savingOf(plan, account.id)
      const chosen = accountType(type)
      const asked = !receivesPay(plan, draftAccount(plan, account, type, name))
      if (asked || (stored && dropsPaySaving(stored, chosen))) {
        const read = readSaving(typed.saving, { plan, type: chosen, stored })
        read.problems.forEach(({ field, message }) => refuse(['saving', field], message))
        saving = read.saving
      }
    }

    if (refused || !type || !balance.ok) return z.NEVER
    return { type, name, balance: balance.value, annualReturn, annualFee, saving }
  })

type Typed = z.input<typeof accountFields>

const rateText = (rate: number | null) => (rate === null ? '' : formatRate(rate))

function typed(plan: PlanDoc, account: Account | null): Typed {
  const saving = typedSaving(plan, account)
  if (!account) return { type: '', name: '', balance: '', annualReturn: '', annualFee: '', saving }
  return {
    saving,
    type: account.type,
    name: account.name,
    balance: formatAmount(openingBalanceCents(account)),
    annualReturn: rateText(account.annualReturn),
    annualFee: rateText(account.annualFee),
  }
}

/** A new account is named after its type until the person types in the field. */
function Name({ follows }: { follows: boolean }) {
  const { field, fieldState } = useController<Typed, 'name'>({ name: 'name' })
  const type = useWatch<Typed, 'type'>({ name: 'type' })
  const { setValue } = useFormContext<Typed>()
  const { isSubmitted } = useFormState<Typed>()
  const typedIn = useRef(false)

  useEffect(() => {
    if (!follows || typedIn.current) return
    // Marked as a change, so that going back to no type leaves the form unchanged again.
    setValue('name', isTypeId(type) ? accountType(type).label : '', { shouldDirty: true, shouldValidate: isSubmitted })
  }, [follows, type, isSubmitted, setValue])

  return (
    <FormField id="account-name" label="Name" error={fieldState.error?.message}>
      {(ids) => (
        <Input
          type="text"
          autoComplete="off"
          maxLength={NAME_LIMIT}
          {...field}
          {...ids}
          onChange={(event) => {
            typedIn.current = true
            field.onChange(event)
          }}
        />
      )}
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
      {(ids) => <PercentInput {...field} {...ids} signed={name === 'annualReturn'} />}
    </FormField>
  )
}

const RATES = ['annualReturn', 'annualFee'] as const

/** The rates most accounts leave to the plan, so they are out of the way until one is entered or wrong. */
function ReturnAndFees({ plan }: { plan: PlanDoc }) {
  const type = useWatch<Typed, 'type'>({ name: 'type' })
  const [annualReturn, annualFee] = useWatch<Typed, typeof RATES>({ name: RATES })
  const { errors, submitCount } = useFormState<Typed>()
  const { setFocus } = useFormContext<Typed>()
  const { cashReturn, investmentReturn, investmentFee } = plan.assumptions
  // Until a type is chosen, the cash defaults are shown.
  const cash = !isTypeId(type) || isCash({ type })

  const wrong = RATES.find((name) => errors[name])
  const [open, setOpen] = useState(() => !!(annualReturn || annualFee))
  const [submits, setSubmits] = useState(submitCount)
  if (submits !== submitCount) {
    setSubmits(submitCount)
    if (wrong) setOpen(true)
  }

  // A refused save cannot focus a field in a closed section, so that is done once the section has opened.
  const onlyRates = Object.keys(errors).every((key) => (RATES as readonly string[]).includes(key))
  const focus = onlyRates ? wrong : undefined
  const focused = useRef(submitCount)
  useEffect(() => {
    if (focused.current === submitCount) return
    focused.current = submitCount
    if (focus) setFocus(focus)
  }, [submitCount, focus, setFocus])

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-4">
      <CollapsibleTrigger className="group flex min-h-9 items-center gap-1 self-start rounded-md text-left text-sm font-medium">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 group-data-panel-open:rotate-90" />
        Return and fees
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4">
        <Rate name="annualReturn" label="Yearly return" assumed={cash ? cashReturn : investmentReturn} />
        {/* The plan's fee is for investments. A cash account pays one only if it has its own. */}
        <Rate name="annualFee" label="Yearly fee" assumed={cash ? NO_FEE : investmentFee} />
      </CollapsibleContent>
    </Collapsible>
  )
}

const CHOOSE_AGAIN = 'Leftover cash goes here now. You will choose again.'

/** Said when the type that is picked cannot take the leftover cash the account gets now. */
function LeftOverLost({ plan, account }: { plan: PlanDoc; account: Account }) {
  const type = useWatch<Typed, 'type'>({ name: 'type' })
  if (!isTypeId(type) || !dropsLeftOver(plan, { id: account.id, type })) return null
  return (
    <p role="status" className="text-sm">
      {CHOOSE_AGAIN}
    </p>
  )
}

type Saved = Account & { saving?: Contribution | null }

/** The account and its saving are written in one change. */
function put(plan: PlanDoc, { saving, ...account }: Saved): PlanDoc {
  const next = putAccount(plan, account)
  // A saving the form did not ask about stays, as far as the type still allows it.
  return putContribution(next, account.id, saving === undefined ? savingOf(next, account.id) : saving)
}

type AccountFormProps = { plan: PlanDoc; account: Account | null; onClose(closing?: Closing): void }

export function AccountForm({ plan, account, onClose }: AccountFormProps) {
  const cash = plan.accounts.filter(isCash)
  // Income needs somewhere to go, so the last cash account can neither be deleted nor get a type that is not cash.
  const needed = cash.length === 1 && cash[0]!.id === account?.id
  const saves = !!account && !!savingOf(plan, account.id) && receivingAccount(plan).id !== account.id
  // Deleting the chosen account takes the choice with it.
  const chosen = plan.leftover?.to === 'account' && plan.leftover.accountId === account?.id
  const deleteBody = [DELETE_BODY, saves && 'What you add to it stops.', chosen && CHOOSE_AGAIN]

  return (
    <ItemForm
      kind="account"
      existing={account}
      revision={plan.revision}
      schema={accountSchema(plan, account, needed)}
      defaultValues={typed(plan, account)}
      toItem={(values, id): Saved => ({
        saving: values.saving && { ...values.saving, id: values.saving.id || crypto.randomUUID() },
        id,
        ownerId: account?.ownerId ?? plan.members[0]!.id,
        type: values.type,
        name: values.name,
        openingCents: values.balance,
        annualReturn: values.annualReturn,
        annualFee: values.annualFee,
        balanceMonth:
          account && openingBalanceCents(account) === values.balance
            ? account.balanceMonth
            : toMonthKey(currentMonth()),
      })}
      put={put}
      remove={removeAccount}
      deleteBlockedReason={needed ? NEEDS_CASH : undefined}
      deleteBody={deleteBody.filter(Boolean).join(' ')}
      onClose={onClose}
    >
      <TypePicker blank={!account} cashOnly={needed} />
      {account && <LeftOverLost plan={plan} account={account} />}
      <Name follows={!account} />
      <Balance />
      <ContributionFields plan={plan} account={account} />
      <ReturnAndFees plan={plan} />
    </ItemForm>
  )
}
