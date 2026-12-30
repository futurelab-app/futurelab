import type { Ref } from 'react'
import { formatAmount } from '@/shared/format'
import { parseMoney } from '@/shared/parse'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/shared/ui/input-group'
import type { FieldIds } from './FormField'

type MoneyInputProps = FieldIds & {
  value: string
  onChange(text: string): void
  onBlur?(): void
  readOnly?: boolean
  name?: string
  ref?: Ref<HTMLInputElement>
}

/** Holds the typed text, and writes it out in full on leaving when it is an amount. */
export function MoneyInput({ value, onChange, onBlur, ...input }: MoneyInputProps) {
  function leave() {
    const parsed = parseMoney(value)
    if (parsed.ok) {
      const written = formatAmount(parsed.value)
      if (written !== value) onChange(written)
    }
    onBlur?.()
  }

  return (
    <InputGroup>
      <InputGroupAddon>
        <InputGroupText>$</InputGroupText>
      </InputGroupAddon>
      <InputGroupInput
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={leave}
        {...input}
      />
    </InputGroup>
  )
}
