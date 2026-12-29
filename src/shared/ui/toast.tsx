import { Toast as ToastPrimitive } from '@base-ui/react/toast'

const manager = ToastPrimitive.createToastManager()

/** Shows a short confirmation that goes away by itself. Repeating an id does not add a second one. */
// eslint-disable-next-line react-refresh/only-export-components
export function showToast(id: string, text: string): void {
  manager.add({ id, title: text })
}

function Toasts() {
  return ToastPrimitive.useToastManager().toasts.map((toast) => (
    <ToastPrimitive.Root
      key={toast.id}
      toast={toast}
      data-slot="toast"
      className="pointer-events-auto mx-4 mb-[max(0.75rem,env(safe-area-inset-bottom))] rounded-xl border bg-popover text-popover-foreground shadow-lg transition-[opacity,translate] duration-200 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0 motion-reduce:transition-none sm:mr-4 sm:w-96 sm:self-end"
    >
      {/* No Toast.Content: it is for stacked toasts, and measuring inside its observer draws a browser error. */}
      <ToastPrimitive.Title render={<p />} className="p-4 text-sm wrap-anywhere" />
    </ToastPrimitive.Root>
  ))
}

/** Where the confirmations appear. They take up room where this is put, so the caller decides what they are above. */
export function Toaster() {
  return (
    <ToastPrimitive.Provider toastManager={manager}>
      <ToastPrimitive.Viewport className="flex flex-col">
        <Toasts />
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Provider>
  )
}
