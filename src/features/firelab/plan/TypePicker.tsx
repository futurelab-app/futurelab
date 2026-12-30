import { useController } from 'react-hook-form'
import { ACCOUNT_TYPES, isCash } from '@/domain/accountTypes'
import { FormField } from '@/shared/inputs/FormField'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/shared/ui/native-select'

const GROUPS = [...new Set(ACCOUNT_TYPES.map((type) => type.group))]

type TypePickerProps = {
  /** Offers a blank choice, for an account that has no type yet. */
  blank: boolean
  /** Only cash types can be chosen, for the account the plan cannot do without. */
  cashOnly: boolean
}

export function TypePicker({ blank, cashOnly }: TypePickerProps) {
  const { field, fieldState } = useController<{ type: string }, 'type'>({ name: 'type' })
  const description = ACCOUNT_TYPES.find((type) => type.id === field.value)?.description
  const helper = cashOnly ? 'Your plan needs one cash account to receive your income.' : description

  return (
    <FormField
      id="account-type"
      label="Type"
      // The only error the last cash account can get says the same as its helper.
      helper={fieldState.error ? undefined : helper}
      error={fieldState.error?.message}
    >
      {(ids) => (
        <NativeSelect className="w-full" {...ids} {...field}>
          {blank && <NativeSelectOption value="">Choose a type</NativeSelectOption>}
          {GROUPS.map((group) => (
            <NativeSelectOptGroup key={group} label={group}>
              {ACCOUNT_TYPES.filter((type) => type.group === group).map((type) => (
                <NativeSelectOption key={type.id} value={type.id} disabled={cashOnly && !isCash({ type: type.id })}>
                  {type.label}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
}
