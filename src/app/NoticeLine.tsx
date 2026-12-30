import { useState, type ReactNode } from 'react'
import { dismissNotice, useNotice } from '@/shared/notices'
import { Button } from '@/shared/ui/button'

/** The card of a line above the main content. While it is not shown, what is in it takes no room. */
export function LineFrame({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    <div className={shown ? 'mx-auto max-w-7xl px-4 pb-4 sm:px-6 lg:px-8' : undefined}>
      <div
        className={
          shown ? 'flex flex-col items-start gap-3 rounded-xl bg-card p-4 sm:flex-row sm:items-center' : undefined
        }
      >
        {children}
      </div>
    </div>
  )
}

/** The one line above the main content that says what was just replaced. */
export function NoticeLine() {
  const notice = useNotice()
  const [undoing, setUndoing] = useState(false)

  async function run(undo: () => Promise<void>) {
    setUndoing(true)
    try {
      await undo()
    } finally {
      setUndoing(false)
    }
  }

  return (
    <LineFrame shown={!!notice}>
      {/* Present before it has text, so that the text is announced. */}
      <p role="status" className="min-w-0 flex-1 wrap-anywhere">
        {notice?.text}
      </p>
      {notice && (
        <div className="flex flex-wrap gap-2">
          {notice.undo && (
            <Button
              variant="outline"
              onClick={() => void run(notice.undo!.run)}
              disabled={undoing}
              focusableWhenDisabled
            >
              {notice.undo.label}
            </Button>
          )}
          <Button variant="outline" onClick={dismissNotice} disabled={undoing} focusableWhenDisabled>
            Dismiss
          </Button>
        </div>
      )}
    </LineFrame>
  )
}
