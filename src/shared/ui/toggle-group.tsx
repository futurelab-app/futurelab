import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'
import { cn } from 'cn'

// Holds Toggle segments, which wrap onto a second line when they do not fit side by side.
function ToggleGroup<Value extends string>({ className, ...props }: ToggleGroupPrimitive.Props<Value>) {
  return (
    <ToggleGroupPrimitive data-slot="toggle-group" className={cn('flex w-fit flex-wrap gap-2', className)} {...props} />
  )
}

export { ToggleGroup }
