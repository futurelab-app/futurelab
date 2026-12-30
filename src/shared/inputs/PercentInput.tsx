import type { ComponentProps } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/shared/ui/input-group'

type PercentInputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string
  onChange(text: string): void
  /** Whether a value below zero can be entered. The decimal keypad of a phone has no minus sign. */
  signed?: boolean
}

/** Holds the typed text of a percentage, with its sign after it. */
export function PercentInput({ value, onChange, signed = false, ...input }: PercentInputProps) {
  return (
    <InputGroup className="has-[input:read-only]:bg-muted">
      <InputGroupInput
        type="text"
        inputMode={signed ? 'text' : 'decimal'}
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
