import type { ComponentProps } from 'react'
import { Input } from '@/shared/ui/input'

type Props = Omit<ComponentProps<typeof Input>, 'onChange' | 'value'> & {
  value: string
  onChange(text: string): void
}

/** A text field for an age or a year. It hands back the text as typed. */
export function WholeNumberInput({ onChange, ...props }: Props) {
  return (
    <Input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className="read-only:bg-muted"
      {...props}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
