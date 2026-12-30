import { useEffect, useRef } from 'react'
import { useController, useFormContext, useFormState, useWatch } from 'react-hook-form'
import { NAME_LIMIT } from '@/domain/plan'
import { FormField } from '@/shared/inputs/FormField'
import { Input } from '@/shared/ui/input'
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select'

type Kinds = readonly { id: string; label: string; description: string }[]

type Typed = { kind: string; name: string }

/** The type, and the name, which a new item takes from its type until the person types in the field. */
export function KindAndName({ id, kinds, follows }: { id: string; kinds: Kinds; follows: boolean }) {
  const kind = useController<Typed, 'kind'>({ name: 'kind' })
  const name = useController<Typed, 'name'>({ name: 'name' })
  const chosen = useWatch<Typed, 'kind'>({ name: 'kind' })
  const { setValue } = useFormContext<Typed>()
  const { isSubmitted } = useFormState<Typed>()
  const typedIn = useRef(false)

  useEffect(() => {
    if (!follows || typedIn.current) return
    // Marked as a change, so that going back to no type leaves the form unchanged again.
    const label = kinds.find((each) => each.id === chosen)?.label ?? ''
    setValue('name', label, { shouldDirty: true, shouldValidate: isSubmitted })
  }, [follows, kinds, chosen, isSubmitted, setValue])

  return (
    <>
      <FormField
        id={`${id}-kind`}
        label="Type"
        helper={kinds.find((each) => each.id === chosen)?.description}
        error={kind.fieldState.error?.message}
      >
        {(ids) => (
          <NativeSelect className="w-full" {...ids} {...kind.field}>
            {follows && <NativeSelectOption value="">Choose a type</NativeSelectOption>}
            {kinds.map((each) => (
              <NativeSelectOption key={each.id} value={each.id}>
                {each.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <FormField id={`${id}-name`} label="Name" error={name.fieldState.error?.message}>
        {(ids) => (
          <Input
            type="text"
            autoComplete="off"
            maxLength={NAME_LIMIT}
            {...name.field}
            {...ids}
            onChange={(event) => {
              typedIn.current = true
              name.field.onChange(event)
            }}
          />
        )}
      </FormField>
    </>
  )
}
