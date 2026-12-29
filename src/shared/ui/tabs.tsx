import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cn } from 'cn'

// Horizontal only, and no style depends on an outer element, because the list may be shown elsewhere on the page.
function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn('flex flex-col gap-2', className)} {...props} />
}

function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn('flex gap-1', className)} {...props} />
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        'relative inline-flex h-9 flex-1 items-center justify-center rounded-md px-2 text-sm font-medium text-muted-foreground select-none hover:text-foreground data-active:text-foreground',
        'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-link after:opacity-0 data-active:after:opacity-100',
        className,
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn('min-w-0', className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
