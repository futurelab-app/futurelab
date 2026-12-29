import { useController } from 'react-hook-form'
import { EXPENSE_CATEGORIES, type Expense, type PlanDoc } from '@/domain/plan'
import { FormField } from '@/shared/inputs/FormField'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'
import { AmountFields, NameField } from './AmountFields'
import { expenseSchema, typedExpense, type ExpenseTyped } from './cashFlowForm'
import { DateRefEditor } from './DateRefEditor'
import { ItemForm, type Closing } from './ItemForm'

function Category() {
  const { field } = useController<ExpenseTyped, 'category'>({ name: 'category' })

  return (
    <FormField id="expense-category" label="Category">
      {(ids) => (
        <NativeSelect className="w-full" {...ids} {...field}>
          {EXPENSE_CATEGORIES.map((category) => (
            <NativeSelectOption key={category} value={category}>
              {category}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
}

const put = (plan: PlanDoc, expense: Expense): PlanDoc => ({
  ...plan,
  expenses: plan.expenses.some(({ id }) => id === expense.id)
    ? plan.expenses.map((other) => (other.id === expense.id ? expense : other))
    : [...plan.expenses, expense],
})

const remove = (plan: PlanDoc, id: string): PlanDoc => ({
  ...plan,
  expenses: plan.expenses.filter((expense) => expense.id !== id),
})

type ExpenseFormProps = { plan: PlanDoc; expense: Expense | null; onClose(closing?: Closing): void }

export function ExpenseForm({ plan, expense, onClose }: ExpenseFormProps) {
  return (
    <ItemForm
      kind="expense"
      existing={expense}
      revision={plan.revision}
      schema={expenseSchema(plan, expense)}
      defaultValues={typedExpense(expense)}
      toItem={(values, id): Expense => ({ ...values, id })}
      put={put}
      remove={remove}
      onClose={onClose}
    >
      <NameField />
      <Category />
      <AmountFields plan={plan} offered={['planExpenseGrowth', 'custom', 'none']}>
        <DateRefEditor plan={plan} />
      </AmountFields>
    </ItemForm>
  )
}
