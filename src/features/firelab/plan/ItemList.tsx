import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { LIST_LIMITS } from '@/domain/plan'
import { Button } from '@/shared/ui/button'
import { Skeleton } from '@/shared/ui/skeleton'
import { useReadOnly } from '../services/planEditor'
import type { Closing, ItemKind } from './ItemForm'
import { afterOpenForm } from './openForm'

/** The list each kind of item is kept in, which is also the word for several of them. */
const LISTS: Record<ItemKind, keyof typeof LIST_LIMITS> = {
  account: 'accounts',
  income: 'incomes',
  expense: 'expenses',
  property: 'properties',
  loan: 'loans',
}

export type ItemListProps<Item> = {
  kind: ItemKind
  /** Null while loading. */
  items: Item[] | null
  /** What to say below the rows, while there is something missing to say. */
  empty: { heading?: string; body: string } | null
  row(item: Item): ReactNode
  form(item: Item | null, close: (closing?: Closing) => void): ReactNode
}

/** The open form: of an item, or of a new one while `id` is null. A new `run` starts the same form over. */
type Editing<Item> = { id: string | null; item: Item | null; index: number; run: number }

export function ItemList<Item extends { id: string; name: string }>(props: ItemListProps<Item>) {
  const { kind, items, empty, row, form } = props
  const readOnly = useReadOnly()
  const [editing, setEditing] = useState<Editing<Item> | null>(null)
  // The row whose button takes focus, or null for the Add button. A new object for every form that closes.
  const [returnTo, setReturnTo] = useState<{ id: string | null } | null>(null)
  const list = useRef<HTMLDivElement>(null)

  // Runs once the closed form's button is back in the page.
  useEffect(() => {
    if (!returnTo) return
    // A dialog that closed with the form hands focus back in a microtask, so this one comes after it.
    queueMicrotask(() => {
      const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button[data-opens]') ?? [])]
      // A new item has no button of its own yet, and neither has a deleted one.
      const button = buttons.find((each) => each.dataset.opens === returnTo.id) ?? buttons.at(-1)
      button?.focus()
    })
  }, [returnTo])

  if (!items) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    )
  }

  const limit = LIST_LIMITS[LISTS[kind]]
  const full = items.length >= limit
  const limitId = `${kind}-limit`

  function open(item: Item | null, index: number) {
    const id = item?.id ?? null
    if (editing && editing.id === id) return
    afterOpenForm(() => setEditing({ id, item, index, run: 0 }))
  }

  function close(closing?: Closing) {
    const latest = items!.find((item) => item.id === editing?.id)
    if (closing === 'reload' && latest) {
      setEditing({ ...editing!, item: latest, run: editing!.run + 1 })
      return
    }
    // A deleted item's row may still be on screen for a moment, so its button is not the one to return to.
    if (closing !== 'makeWay') setReturnTo({ id: closing === 'deleted' ? null : editing!.id })
    setEditing(null)
  }

  // An item deleted in another tab keeps its place while its form is open, so that nothing typed is lost.
  const shown = [...items]
  if (editing?.id && !items.some((item) => item.id === editing.id)) {
    shown.splice(Math.min(editing.index, shown.length), 0, editing.item!)
  }

  return (
    <div ref={list} className="flex flex-col gap-4">
      {shown.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shown.map((item, index) => (
            <li key={item.id}>
              {editing?.id === item.id ? (
                <Fragment key={editing.run}>{form(item, close)}</Fragment>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-background px-4 py-2">
                  <div className="min-w-0 flex-1 basis-32">{row(item)}</div>
                  <Button
                    data-opens={item.id}
                    type="button"
                    variant="outline"
                    aria-label={`Edit ${item.name}`}
                    disabled={readOnly}
                    onClick={() => open(item, index)}
                  >
                    Edit
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {empty && (
        <div className="text-sm">
          {empty.heading && <h3 className="font-medium">{empty.heading}</h3>}
          <p className="text-muted-foreground">{empty.body}</p>
        </div>
      )}
      {editing && editing.id === null ? (
        <Fragment key={editing.run}>{form(null, close)}</Fragment>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <Button
            data-opens=""
            type="button"
            variant="outline"
            disabled={readOnly || full}
            // The reason is read out with the button, so it has to stay reachable.
            focusableWhenDisabled={full}
            aria-describedby={full ? limitId : undefined}
            onClick={() => open(null, shown.length)}
          >
            Add {kind}
          </Button>
          {full && (
            <p id={limitId} className="text-sm text-muted-foreground">
              You have reached the limit of {limit} {LISTS[kind]}. Delete one to add another.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
