import * as React from 'react'
import { cn } from 'cn'

function Badge({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="badge"
      className={cn(
        'inline-flex w-fit shrink-0 items-center rounded-4xl border border-border bg-popover px-2 text-sm font-normal whitespace-nowrap',
        className,
      )}
      {...props}
    />
  )
}

export { Badge }
