import type { ComponentProps } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/shared/ui/input-group'

type PercentInputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string
  onChange(text: string): void
}

/** Holds the typed text of a percentage, with its sign after it. */
export function PercentInput({ value, onChange, ...input }: PercentInputProps) {
  return (
    <InputGroup className="has-[input:read-only]:bg-muted">
      <InputGroupInput
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...input}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>%</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}
