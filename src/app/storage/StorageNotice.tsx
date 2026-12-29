import { applyUpdate, useUpdateState } from '@/app/update/update'
import { reloadUnlessDraft, useHasDraft } from '@/shared/drafts'
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert'
import { Button } from '@/shared/ui/button'

type Props = { status: 'readOnly' | 'updatedElsewhere' }

function wording(status: Props['status'], hasDraft: boolean): { title: string; body: string } {
  switch (status) {
    case 'readOnly':
      return {
        title: 'This plan was saved by a newer version',
        body: 'You can look, but not change anything, until you update.',
      }
    case 'updatedElsewhere':
      return {
        title: 'FutureLab was updated in another tab',
        body: hasDraft
          ? "Changes not saved in this tab can't be saved. Copy what you need, then reload."
          : 'Reload to continue.',
      }
  }
}

function Action({ status }: Props) {
  const update = useUpdateState()

  if (status === 'readOnly' && update !== 'none') {
    return (
      <Button
        variant="outline"
        className="mt-2 justify-self-start"
        onClick={() => void applyUpdate()}
        disabled={update === 'updating'}
        focusableWhenDisabled
      >
        Update now
      </Button>
    )
  }

  // After an upgrade elsewhere nothing typed here can be saved, and the message says so before this is pressed.
  const reload = status === 'readOnly' ? reloadUnlessDraft : () => window.location.reload()

  return (
    <Button variant="outline" className="mt-2 justify-self-start" onClick={reload}>
      Reload
    </Button>
  )
}

export function StorageNotice({ status }: Props) {
  const { title, body } = wording(status, useHasDraft())

  return (
    <div className="mx-auto max-w-7xl px-4 pb-4 sm:px-6 lg:px-8">
      <Alert>
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        <Action status={status} />
      </Alert>
    </div>
  )
}
