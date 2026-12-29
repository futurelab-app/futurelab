import { useId } from 'react'
import { toMonthIndex } from '@/domain/months'
import type { DollarMode } from '@/engines/projection/summary'
import { formatMonth } from '@/shared/format'
import { Toggle } from '@/shared/ui/toggle'
import { ToggleGroup } from '@/shared/ui/toggle-group'

type Props = {
  mode: DollarMode
  onChange: (mode: DollarMode) => void
  /** The plan's first month, which today's dollars are dollars of. Unknown while the plan loads. */
  startMonth?: string
  disabled: boolean
}

export function DollarSwitch({ mode, onChange, startMonth, disabled }: Props) {
  const helper = useId()
  const explained = mode === 'today' && startMonth !== undefined

  return (
    <div className="flex flex-col gap-2">
      <ToggleGroup<DollarMode>
        aria-label="Dollars shown"
        aria-describedby={explained ? helper : undefined}
        value={[mode]}
        // Pressing the selected segment would clear it, and one is always selected.
        onValueChange={([next]) => next && onChange(next)}
        disabled={disabled}
      >
        <Toggle value="today">Today's dollars</Toggle>
        <Toggle value="future">Future dollars</Toggle>
      </ToggleGroup>
      {explained && (
        <p id={helper} className="text-sm text-muted-foreground">
          Today's dollars means {formatMonth(toMonthIndex(startMonth))} dollars.
        </p>
      )}
    </div>
  )
}
