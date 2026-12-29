import { Toggle as TogglePrimitive } from '@base-ui/react/toggle'
import { cn } from 'cn'
import { Check } from 'lucide-react'

// The check is always there, so choosing a segment does not move the others.
function Toggle({ className, children, ...props }: TogglePrimitive.Props) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(
        'group/toggle inline-flex h-9 items-center justify-center gap-1 rounded-md border border-input px-2.5 text-sm font-medium whitespace-nowrap select-none',
        'not-aria-pressed:hover:bg-muted aria-pressed:border-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground data-disabled:pointer-events-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <Check aria-hidden="true" className="invisible size-4 shrink-0 group-aria-pressed/toggle:visible" />
      {children}
    </TogglePrimitive>
  )
}

export { Toggle }
