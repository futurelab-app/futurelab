import { useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/shared/ui/alert-dialog'
import { Button } from '@/shared/ui/button'

export type ConfirmDialogProps = {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  busyLabel?: string
  cancelLabel: string
  destructive?: boolean
  /** When this fails the dialog closes, and saying so is the caller's job. */
  onConfirm(): void | Promise<void>
  onCancel(): void
  /** False when the caller places focus itself as the dialog closes. */
  finalFocus?: boolean
}

/** Asks before something is deleted or discarded. Focus starts on the safe choice, and Escape chooses it. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, title, body, confirmLabel, busyLabel = confirmLabel, cancelLabel } = props
  const cancel = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)

  async function confirm() {
    setBusy(true)
    try {
      await props.onConfirm()
    } catch {
      props.onCancel()
    } finally {
      setBusy(false)
    }
  }

  return (
    // An action that has started cannot be taken back, so nothing cancels it.
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && props.onCancel()}>
      <AlertDialogContent initialFocus={cancel} finalFocus={props.finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button ref={cancel} variant="outline" onClick={props.onCancel} disabled={busy} focusableWhenDisabled>
            {cancelLabel}
          </Button>
          <Button
            variant={props.destructive ? 'destructive' : 'default'}
            onClick={() => void confirm()}
            disabled={busy}
            focusableWhenDisabled
          >
            {busy ? busyLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
