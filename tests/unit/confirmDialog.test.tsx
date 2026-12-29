import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { ConfirmDialog } from '@/shared/ConfirmDialog'

function show(onConfirm: () => Promise<void>) {
  const onCancel = vi.fn()
  render(
    <ConfirmDialog
      open
      title="Delete it?"
      body="It can't be undone."
      confirmLabel="Delete"
      busyLabel="Deleting…"
      cancelLabel="Keep it"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  )
  return onCancel
}

test('closes when the action fails', async () => {
  const onCancel = show(() => Promise.reject(new Error()))

  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

  expect(onCancel).toHaveBeenCalledTimes(1)
})

test('runs the action once and cannot be cancelled while it runs', async () => {
  const onConfirm = vi.fn(() => new Promise<void>(() => {}))
  const onCancel = show(onConfirm)

  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  await userEvent.click(screen.getByRole('button', { name: 'Deleting…' }))
  await userEvent.click(screen.getByRole('button', { name: 'Keep it' }))
  await userEvent.keyboard('{Escape}')

  expect(onConfirm).toHaveBeenCalledTimes(1)
  expect(onCancel).not.toHaveBeenCalled()
})
