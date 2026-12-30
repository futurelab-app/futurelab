import { useEffect, useRef } from 'react'
import { useController, useFormContext, useWatch } from 'react-hook-form'
import { LOAN_KINDS, lowerExpense } from '@/domain/debtAndProperty'
import { coversInterest } from '@/domain/loans'
import { toMonthKey } from '@/domain/months'
import { LOAN_RATE_LIMITS, type Expense, type Loan, type PlanDoc } from '@/domain/plan'
import { z } from '@/domain/zod'
import { formatAmount, formatRate } from '@/shared/format'
import { moneyError, percentError } from '@/shared/inputs/errorText'
import { FormField } from '@/shared/inputs/FormField'
import { MoneyInput } from '@/shared/inputs/MoneyInput'
import { PercentInput } from '@/shared/inputs/PercentInput'
import { parseMoney, parsePercent } from '@/shared/parse'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'
import { expensesToOffer, interestProblem, lowering, payoffLine, pickExpense } from '../services/loanView'
import { currentMonth } from '../services/planning'
import { Choices } from './Choices'
import { ItemForm, type Closing } from './ItemForm'
import { readKindAndName } from './kindForm'
import { KindAndName } from './KindFields'

const ANSWERS = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
]

const fields = z.object({
  kind: z.string(),
  name: z.string(),
  balance: z.string(),
  rate: z.string(),
  payment: z.string(),
  /** Whether spending already includes the payment, then which expense does, and what becomes of it. */
  includes: z.string(),
  expenseId: z.string(),
  lower: z.string(),
})

type Typed = z.input<typeof fields>

/** The balance, rate and payment as typed, or null while one of them is not an amount a loan can have. */
function readTerms({ balance, rate, payment }: Pick<Typed, 'balance' | 'rate' | 'payment'>) {
  const owed = parseMoney(balance)
  const yearly = parsePercent(rate, LOAN_RATE_LIMITS.min, LOAN_RATE_LIMITS.max)
  const monthly = parseMoney(payment)
  if (!owed.ok || !yearly.ok || !monthly.ok || monthly.value === 0) return null
  return { balanceCents: owed.value, annualRate: yearly.value, paymentCents: monthly.value }
}

/** `offered` are the expenses that may include the payment, and `asks` whether that is asked at all. */
const loanSchema = (offered: Expense[], asks: boolean) =>
  fields.transform((typed, context) => {
    let refused = false
    const refuse = (field: string, message: string) => {
      refused = true
      context.addIssue({ code: 'custom', path: [field], message })
    }

    const { kind, name } = readKindAndName(typed, LOAN_KINDS, refuse)

    const balance = parseMoney(typed.balance)
    if (!balance.ok) {
      const unread = balance.error === 'empty' || balance.error === 'notANumber'
      refuse('balance', unread ? 'Enter an amount such as 15,000.' : moneyError('amount', balance.error))
    }
    const rate = parsePercent(typed.rate, LOAN_RATE_LIMITS.min, LOAN_RATE_LIMITS.max)
    // A blank rate is told the same as a wrong one.
    if (!rate.ok) refuse('rate', percentError('rate', 'notANumber', LOAN_RATE_LIMITS))

    const payment = parseMoney(typed.payment)
    const terms = readTerms(typed)
    if (!payment.ok && payment.error === 'tooLarge') refuse('payment', moneyError('payment', payment.error))
    else if (!payment.ok || payment.value === 0) refuse('payment', 'Enter an amount such as 400.')
    else if (terms) {
      const problem = interestProblem(terms)
      if (problem) refuse('payment', problem)
    }

    let lowered: Expense | null = null
    if (asks && typed.includes !== 'yes' && typed.includes !== 'no') refuse('includes', 'Choose yes or no.')
    else if (asks && typed.includes === 'yes' && offered.length) {
      const expense = pickExpense(offered, typed.expenseId)
      if (!expense) refuse('expenseId', 'Choose which expense includes it.')
      else if (payment.ok && payment.value > 0 && lowerExpense(expense, payment.value) !== null) {
        if (typed.lower === 'lower') lowered = expense
        else if (typed.lower !== 'keep') refuse('lower', 'Choose whether to lower it.')
      }
    }

    if (refused || !kind || !balance.ok || !rate.ok || !payment.ok) return z.NEVER
    return { kind, name, balanceCents: balance.value, annualRate: rate.value, paymentCents: payment.value, lowered }
  })

function typed(loan: Loan | null): Typed {
  const unasked = { includes: '', expenseId: '', lower: '' }
  if (!loan) return { kind: '', name: '', balance: '', rate: '', payment: '', ...unasked }
  return {
    kind: loan.kind,
    name: loan.name,
    balance: formatAmount(loan.balanceCents),
    rate: formatRate(loan.annualRate),
    payment: formatAmount(loan.paymentCents),
    ...unasked,
  }
}

const useTerms = () => {
  const [balance, rate, payment] = useWatch<Typed, ['balance', 'rate', 'payment']>({
    name: ['balance', 'rate', 'payment'],
  })
  return readTerms({ balance, rate, payment })
}

function Balance() {
  const { field, fieldState } = useController<Typed, 'balance'>({ name: 'balance' })

  return (
    <FormField id="loan-balance" label="Amount still owed" error={fieldState.error?.message}>
      {(ids) => <MoneyInput {...field} {...ids} />}
    </FormField>
  )
}

function Rate() {
  const { field, fieldState } = useController<Typed, 'rate'>({ name: 'rate' })

  return (
    <FormField
      id="loan-rate"
      label="Interest rate per year"
      helper="Find it on your loan statement. It decides how long payoff takes."
      error={fieldState.error?.message}
    >
      {(ids) => <PercentInput {...field} {...ids} />}
    </FormField>
  )
}

/** A stored loan whose payment does not cover the interest is said to be so as soon as it is opened. */
function Payment({ stored }: { stored: Loan | null }) {
  const { field, fieldState } = useController<Typed, 'payment'>({ name: 'payment' })
  const terms = useTerms()
  const stuck = stored && !coversInterest(stored) && terms ? interestProblem(terms) : null

  return (
    <FormField
      id="loan-payment"
      label="Monthly payment"
      helper="A fixed amount each month. For a mortgage, leave out property tax and insurance; add those as expenses."
      error={fieldState.error?.message ?? stuck}
    >
      {(ids) => <MoneyInput {...field} {...ids} />}
    </FormField>
  )
}

/** When the loan is paid off, once it can be told, and for a saved loan what a new payment leaves alone. */
function Outlook({ plan, stored }: { plan: PlanDoc; stored: Loan | null }) {
  const terms = useTerms()
  const payment = parseMoney(useWatch<Typed, 'payment'>({ name: 'payment' }))

  return (
    // In the page before anything is said, and it takes no room while empty.
    <div aria-live="polite" className="flex flex-col gap-2 text-sm empty:-mt-4">
      {terms && !interestProblem(terms) && <p className="tabular-nums">{payoffLine(plan, terms)}</p>}
      {stored && payment.ok && payment.value !== stored.paymentCents && (
        <p>Your expenses were not changed. Check that they do not include this payment.</p>
      )}
    </div>
  )
}

function SpendingQuestion({ offered }: { offered: Expense[] }) {
  const includes = useController<Typed, 'includes'>({ name: 'includes' })
  const expenseId = useController<Typed, 'expenseId'>({ name: 'expenseId' })
  const lower = useController<Typed, 'lower'>({ name: 'lower' })
  const payment = parseMoney(useWatch<Typed, 'payment'>({ name: 'payment' }))
  const { setValue } = useFormContext<Typed>()
  const chosen = pickExpense(offered, expenseId.field.value)
  const change = chosen && payment.ok && payment.value > 0 ? lowering(chosen, payment.value) : null

  // What was decided about one expense is not carried over to another.
  const decidedFor = useRef(chosen?.id)
  useEffect(() => {
    if (decidedFor.current === chosen?.id) return
    decidedFor.current = chosen?.id
    setValue('lower', '')
  }, [chosen?.id, setValue])

  return (
    <>
      <Choices
        id="loan-includes"
        legend="Does your spending already include this payment?"
        options={ANSWERS}
        value={includes.field.value}
        onChange={includes.field.onChange}
        error={includes.fieldState.error?.message}
        inputRef={includes.field.ref}
      />
      {includes.field.value === 'yes' && !offered.length && (
        <p className="text-sm">You have no spending entered, so nothing needs lowering.</p>
      )}
      {includes.field.value === 'yes' && offered.length > 0 && (
        <FormField id="loan-expense" label="Which expense includes it?" error={expenseId.fieldState.error?.message}>
          {(ids) => (
            <NativeSelect className="w-full" {...ids} {...expenseId.field} value={chosen?.id ?? ''}>
              {offered.length > 1 && <NativeSelectOption value="">Choose an expense</NativeSelectOption>}
              {offered.map((expense) => (
                <NativeSelectOption key={expense.id} value={expense.id}>
                  {expense.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
      )}
      {includes.field.value === 'yes' && change && !change.lowerLabel && (
        <p className="text-sm wrap-break-word">{change.text}</p>
      )}
      {includes.field.value === 'yes' && change?.lowerLabel && (
        <Choices
          id="loan-lower"
          legend={<span className="wrap-anywhere">{change.text}</span>}
          options={[
            { value: 'lower', label: change.lowerLabel },
            { value: 'keep', label: 'Leave it unchanged (the payment would count twice)' },
          ]}
          value={lower.field.value}
          onChange={lower.field.onChange}
          error={lower.fieldState.error?.message}
          inputRef={lower.field.ref}
        />
      )}
    </>
  )
}

/** A loan, with the expense to lower when the person chose that, as the form showed it. */
type Item = { id: string; name: string; loan: Loan; lowered: Expense | null }

/** Writes the loan and the lowered expense together. The new amount comes from the stored expense. */
function put(plan: PlanDoc, { loan, lowered }: Item): PlanDoc {
  return {
    ...plan,
    loans: plan.loans.some(({ id }) => id === loan.id)
      ? plan.loans.map((other) => (other.id === loan.id ? loan : other))
      : [...plan.loans, loan],
    expenses: plan.expenses.map((expense) =>
      expense.id === lowered?.id ? { ...expense, amountCents: lowerExpense(expense, loan.paymentCents)! } : expense,
    ),
  }
}

const remove = (plan: PlanDoc, id: string): PlanDoc => ({ ...plan, loans: plan.loans.filter((loan) => loan.id !== id) })

/** The expense to lower was changed or deleted since the form showed it. */
const clashes = (latest: PlanDoc, { lowered }: Item) =>
  !!lowered && JSON.stringify(latest.expenses.find(({ id }) => id === lowered.id)) !== JSON.stringify(lowered)

type LoanFormProps = { plan: PlanDoc; loan: Loan | null; onClose(closing?: Closing): void }

export function LoanForm({ plan, loan, onClose }: LoanFormProps) {
  const offered = expensesToOffer(plan)

  return (
    <ItemForm
      kind="loan"
      existing={loan && { id: loan.id, name: loan.name, loan, lowered: null }}
      revision={plan.revision}
      schema={loanSchema(offered, !loan)}
      defaultValues={typed(loan)}
      toItem={({ lowered, ...values }, id): Item => ({
        id,
        name: values.name,
        loan: {
          ...values,
          id,
          ownerId: loan?.ownerId ?? plan.members[0]!.id,
          balanceMonth: loan?.balanceCents === values.balanceCents ? loan.balanceMonth : toMonthKey(currentMonth()),
        },
        lowered,
      })}
      put={put}
      remove={remove}
      clashes={clashes}
      deleteBody="Your expenses stay as they are. If you lowered one for this loan, raise it again. This can't be undone."
      onClose={onClose}
    >
      <KindAndName id="loan" kinds={LOAN_KINDS} follows={!loan} />
      <Balance />
      <Rate />
      <Payment stored={loan} />
      <Outlook plan={plan} stored={loan} />
      {!loan && <SpendingQuestion offered={offered} />}
    </ItemForm>
  )
}
