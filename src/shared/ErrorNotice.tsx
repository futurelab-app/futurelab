import { CircleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

export function ErrorNotice({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-1 rounded-md bg-destructive-surface p-4 text-sm">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      {children}
    </p>
  )
}
