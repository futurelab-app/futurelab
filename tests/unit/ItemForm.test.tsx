import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useController } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Expense, PlanDoc } from '@/domain/plan'
import { z } from '@/domain/zod'
import { expense, starter } from './plans'
import { closeAndDeleteAll, connect, tab } from './tabs'

const ELSEWHERE = 'This plan changed in another tab. Your entry is still here.'
const DELETED = 'This item was deleted in another tab.'
const NOT_SAVED = 'Not saved. Free up device storage, then save again.'

// The list and the form are tried with expenses, so that nothing in them can depend on accounts.
const schema = z.object({ name: z.string().trim().min(1, 'Enter name.') })

const put = (plan: PlanDoc, item: Expense): PlanDoc => ({
  ...plan,
  expenses: plan.expenses.some(({ id }) => id === item.id)
    ? plan.expenses.map((other) => (other.id === item.id ? item : other))
    : [...plan.expenses, item],
})
const remove = (plan: PlanDoc, id: string): PlanDoc => ({
  ...plan,
  expenses: plan.expenses.filter((item) => item.id !== id),
})

function NameField() {
  const { field, fieldState } = useController<{ name: string }, 'name'>({ name: 'name' })
  return (
    <>
      <label>
        Name
        <input {...field} />
      </label>
      {fieldState.error && <p>{fieldState.error.message}</p>}
    </>
  )
}

/** A tab showing the expenses of a saved plan, which starts with "Rent" and "Travel". */
async function openScreen(deleteBody?: string, clashes?: (latest: PlanDoc) => boolean) {
  const app = await tab()
  const plan = starter({ cashCents: 100_000 })
  await app.createPlan({
    ...plan,
    expenses: [expense({ id: 'rent', name: 'Rent' }), expense({ id: 'travel', name: 'Travel' })],
  })
  await app.openStorage()
  const { ItemList } = await import('@/features/firelab/plan/ItemList')
  const { ItemForm } = await import('@/features/firelab/plan/ItemForm')
  const { usePlan } = await import('@/features/firelab/services/planning')
  const { changePlan } = await import('@/features/firelab/services/planEditor')
  const drafts = await import('@/shared/drafts')

  function Screen() {
    const state = usePlan()
    if (state.status !== 'ready') return null
    const { plan } = state
    return (
      <ItemList
        kind="expense"
        items={plan.expenses}
        empty={plan.expenses.length ? null : { heading: 'No expenses yet', body: 'Add what you spend.' }}
        row={(item) => <span>{item.name}</span>}
        form={(item, close) => (
          <ItemForm
            kind="expense"
            existing={item}
            revision={plan.revision}
            schema={schema}
            defaultValues={{ name: item?.name ?? '' }}
            toItem={({ name }, id) => ({ ...(item ?? expense()), id, name })}
            put={put}
            remove={remove}
            deleteBody={deleteBody}
            clashes={clashes}
            onClose={close}
          >
            <NameField />
          </ItemForm>
        )}
      />
    )
  }

  render(<Screen />)
  await screen.findByRole('button', { name: 'Edit Rent' })
  return { ...app, changePlan, drafts, user: userEvent.setup() }
}

type App = Awaited<ReturnType<typeof openScreen>>

const names = async (app: App) => (await app.readPlan())!.expenses.map((item) => item.name)
const button = (name: string) => screen.getByRole('button', { name })
const nameInput = () => screen.getByLabelText<HTMLInputElement>('Name')
const noForm = () => expect(screen.queryByLabelText('Name')).toBeNull()

async function edit(app: App, item: string, typed?: string) {
  await app.user.click(button(`Edit ${item}`))
  if (typed === undefined) return
  await app.user.clear(nameInput())
  await app.user.type(nameInput(), typed)
}

/** Saves a change from another tab, as that tab's own screens would. */
async function fromAnotherTab(change: (plan: PlanDoc) => PlanDoc) {
  const other = await tab()
  const plan = (await other.readPlan())!
  expect((await other.savePlan(change(plan), plan.revision)).ok).toBe(true)
}

/** Keeps a write open on the plan table, so that every later read and write waits until it is released. */
async function holdPlans() {
  const database = await connect(indexedDB.open('futurelab'))
  let held = true
  const store = database.transaction('plans', 'readwrite').objectStore('plans')
  const spin = () => {
    if (held) store.count().onsuccess = spin
  }
  spin()
  return () => {
    held = false
  }
}

const renameTravel = (plan: PlanDoc) => put(plan, { ...plan.expenses[1]!, name: 'Holidays' })

afterEach(async () => {
  vi.restoreAllMocks()
  await closeAndDeleteAll()
})

describe('the item list', () => {
  it('shows two rows of placeholders while it loads', async () => {
    const { ItemList } = await import('@/features/firelab/plan/ItemList')

    const { container } = render(
      <ItemList kind="expense" items={null} empty={null} row={() => null} form={() => null} />,
    )

    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(2)
  })

  it('keeps one form open, and asks before switching from a changed one', async () => {
    const app = await openScreen()

    await edit(app, 'Rent')
    await edit(app, 'Travel', 'Holidays')
    expect(screen.getAllByLabelText('Name')).toHaveLength(1)

    await app.user.click(button('Edit Rent'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Discard your changes?' })
    expect(dialog).toHaveTextContent('What you typed in Travel has not been saved.')
    await app.user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(nameInput().value).toBe('Holidays')

    await app.user.click(button('Add expense'))
    await app.user.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(nameInput().value).toBe(''))
    expect(button('Edit Travel')).toBeTruthy()
    expect(await names(app)).toEqual(['Rent', 'Travel'])
  })
})

describe('a full list', () => {
  it.each([
    ['account', 'accounts', 100],
    ['income', 'incomes', 100],
    ['expense', 'expenses', 300],
    ['property', 'properties', 50],
    ['loan', 'loans', 50],
  ] as const)('gives the limit of the %s list as the reason its button is off', async (kind, plural, limit) => {
    const { ItemList } = await import('@/features/firelab/plan/ItemList')
    const list = (count: number) => (
      <ItemList
        kind={kind}
        items={Array.from({ length: count }, (_, index) => ({ id: `${index}`, name: `Item ${index}` }))}
        empty={null}
        row={() => null}
        form={() => null}
      />
    )
    const { rerender } = render(list(limit - 1))
    expect(button(`Add ${kind}`)).not.toHaveAccessibleDescription()

    rerender(list(limit))

    expect(button(`Add ${kind}`)).toHaveAttribute('aria-disabled', 'true')
    expect(button(`Add ${kind}`)).toHaveAccessibleDescription(
      `You have reached the limit of ${limit} ${plural}. Delete one to add another.`,
    )
  })
})

describe('the item form', () => {
  it('saves only on Save, closes, and returns focus to the row', async () => {
    const app = await openScreen()

    await edit(app, 'Rent', 'Mortgage')
    expect(await names(app)).toEqual(['Rent', 'Travel'])
    await app.user.click(button('Save expense'))

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Mortgage', 'Travel'])
    await waitFor(() => expect(document.activeElement).toBe(button('Edit Mortgage')))
  })

  it('writes once for a double press on Save, and is busy while it writes', async () => {
    const app = await openScreen()
    await app.user.click(button('Add expense'))
    await app.user.keyboard('Food')
    const release = await holdPlans()
    const writes = vi.spyOn(IDBObjectStore.prototype, 'put')

    await app.user.dblClick(button('Save expense'))

    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(button('Cancel')).toBeDisabled()
    release()
    await waitFor(noForm)
    expect(writes).toHaveBeenCalledTimes(1)
    expect(await names(app)).toEqual(['Rent', 'Travel', 'Food'])
  })

  it.each([
    [undefined, "The projection updates right away. This can't be undone."],
    ['What you add to it stops.', 'What you add to it stops.'],
  ])('asks before deleting, with the text the caller gives: %s', async (given, shown) => {
    const app = await openScreen(given)
    await edit(app, 'Rent')

    await app.user.click(button('Delete expense'))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Rent?' })
    expect(within(dialog).getByText(shown)).toBeVisible()
    await app.user.click(within(dialog).getByRole('button', { name: 'Keep it' }))
  })

  it('adds a new item with Enter, at the end of the list', async () => {
    const app = await openScreen()

    await app.user.click(button('Add expense'))
    expect(document.activeElement).toBe(nameInput())
    await app.user.keyboard('Food{Enter}')

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Rent', 'Travel', 'Food'])
    await waitFor(() => expect(document.activeElement).toBe(button('Add expense')))
  })

  it('shows field errors on Save and focuses the first', async () => {
    const app = await openScreen()

    await app.user.click(button('Add expense'))
    await app.user.click(button('Save expense'))

    await screen.findByText('Enter name.')
    expect(document.activeElement).toBe(nameInput())
    expect(await names(app)).toEqual(['Rent', 'Travel'])
  })

  it.each([
    ['Cancel', (app: App) => app.user.click(button('Cancel'))],
    ['Escape', (app: App) => app.user.keyboard('{Escape}')],
  ])('on %s closes an unchanged form, and asks about a changed one', async (_, leave) => {
    const app = await openScreen()

    await app.user.click(button('Edit Rent'))
    await leave(app)
    await waitFor(noForm)

    await edit(app, 'Rent', 'Mortgage')
    await leave(app)
    await app.user.click(await screen.findByRole('button', { name: 'Keep editing' }))
    expect(nameInput().value).toBe('Mortgage')

    await app.user.click(nameInput())
    await leave(app)
    await app.user.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(noForm)
    expect(await names(app)).toEqual(['Rent', 'Travel'])
  })

  it('holds back an update only once something has changed', async () => {
    const app = await openScreen()

    await edit(app, 'Rent')
    expect(app.drafts.hasDraftHere()).toBe(false)
    await app.user.type(nameInput(), 'al')
    expect(app.drafts.hasDraftHere()).toBe(true)

    nameInput().blur()
    app.drafts.goToFirstDraft()
    expect(document.activeElement).toBe(nameInput())

    await app.user.click(button('Save expense'))
    await waitFor(() => expect(app.drafts.hasDraftHere()).toBe(false))
  })

  it('keeps the entry when another tab saved first, and saving over it keeps their change', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    await fromAnotherTab(renameTravel)

    await app.user.click(button('Save expense'))

    await screen.findByText(ELSEWHERE)
    expect(nameInput().value).toBe('Mortgage')
    expect(await names(app)).toEqual(['Rent', 'Holidays'])

    await app.user.click(button('Save over the latest version'))

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Mortgage', 'Holidays'])
  })

  it('writes nothing over what has changed since the form showed it, also when told to save over', async () => {
    const changed = (plan: PlanDoc) => plan.expenses[1]!.name !== 'Travel'
    const app = await openScreen(undefined, changed)
    await edit(app, 'Rent', 'Mortgage')
    await fromAnotherTab(renameTravel)

    await app.user.click(button('Save expense'))
    await app.user.click(await screen.findByRole('button', { name: 'Save over the latest version' }))

    await screen.findByText(ELSEWHERE)
    expect(nameInput().value).toBe('Mortgage')
    expect(await names(app)).toEqual(['Rent', 'Holidays'])
  })

  it('can drop the entry and show what the other tab saved', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    await fromAnotherTab((plan) => put(plan, { ...plan.expenses[0]!, name: 'Lease' }))
    await app.user.click(button('Save expense'))
    await screen.findByText(ELSEWHERE)

    await app.user.click(button('Discard my changes and reload'))

    await waitFor(() => expect(nameInput().value).toBe('Lease'))
    expect(screen.queryByText(ELSEWHERE)).toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(false)
    expect(await names(app)).toEqual(['Lease', 'Travel'])
  })

  it('says when the item was deleted in another tab, and can save it again', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    await fromAnotherTab((plan) => remove(plan, 'rent'))
    // The form stays, though its row has gone.
    await waitFor(() => expect(screen.queryByText('Rent')).toBeNull())
    expect(nameInput().value).toBe('Mortgage')

    await app.user.click(button('Save expense'))
    await screen.findByText(DELETED)
    await app.user.click(button('Save it again'))

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Travel', 'Mortgage'])
  })

  it('can drop the entry of a deleted item', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    await fromAnotherTab((plan) => remove(plan, 'rent'))
    await app.user.click(button('Save expense'))
    await screen.findByText(DELETED)

    await app.user.click(button('Discard changes'))

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Travel'])
  })

  it('does not treat a value saved by this tab as a conflict', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    await app.changePlan((plan) => ({
      ...plan,
      assumptions: { ...plan.assumptions, inflation: { value: 0.04, source: 'entered' } },
    }))

    await app.user.click(button('Save expense'))

    await waitFor(noForm)
    expect(await names(app)).toEqual(['Mortgage', 'Travel'])
    expect((await app.readPlan())!.assumptions.inflation.value).toBe(0.04)
  })

  it('keeps the entry when the write fails, and saves on a second try', async () => {
    const app = await openScreen()
    await edit(app, 'Rent', 'Mortgage')
    const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('No room', 'QuotaExceededError')
    })

    await app.user.click(button('Save expense'))

    await screen.findByText(NOT_SAVED)
    expect(nameInput().value).toBe('Mortgage')

    full.mockRestore()
    await app.user.click(button('Save expense'))
    await waitFor(noForm)
    expect(await names(app)).toEqual(['Mortgage', 'Travel'])
  })
})
