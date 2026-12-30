import { TriangleAlert } from 'lucide-react'

export function PaycheckWarning({ sentence }: { sentence: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-warning-surface p-4 sm:flex-row sm:p-6">
      <TriangleAlert aria-hidden="true" className="size-6 shrink-0 text-warning sm:mt-1" />
      <p className="min-w-0 wrap-break-word">{sentence}</p>
    </div>
  )
}
