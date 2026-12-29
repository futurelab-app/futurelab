import { useState } from 'react'
import { deleteAllData } from '@/data/deleteAll'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Button } from '@/shared/ui/button'

type Step = 'idle' | 'asking' | 'deleting' | 'waiting' | 'failed'

/** `onPending` says when a deletion starts and ends, so nothing around it speaks of the data meanwhile. */
export function DeleteAllData({ onPending }: { onPending?(pending: boolean): void }) {
  const [step, setStep] = useState<Step>('idle')

  async function remove() {
    setStep('deleting')
    onPending?.(true)
    const { ok } = await deleteAllData(() => setStep('waiting'))
    setStep(ok ? 'idle' : 'failed')
    onPending?.(false)
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="outline"
        className="text-destructive hover:text-destructive"
        onClick={() => setStep('asking')}
        disabled={step === 'deleting' || step === 'waiting'}
        focusableWhenDisabled
      >
        {step === 'waiting' ? 'Deleting…' : 'Delete all FutureLab data'}
      </Button>
      {/* Present before it has text, so that the text is announced. */}
      <p role="status">{step === 'waiting' && 'Close other FutureLab tabs to finish deleting.'}</p>
      {step === 'failed' && <ErrorNotice>Your data couldn't be deleted. Try again.</ErrorNotice>}
      <ConfirmDialog
        open={step === 'asking' || step === 'deleting'}
        title="Delete all FutureLab data?"
        body="This removes your plan and settings from this browser. There is no backup yet, so it can't be undone. Other sites are not affected."
        confirmLabel="Delete all data"
        busyLabel="Deleting…"
        cancelLabel="Keep my data"
        destructive
        onConfirm={remove}
        onCancel={() => setStep('idle')}
      />
    </div>
  )
}
