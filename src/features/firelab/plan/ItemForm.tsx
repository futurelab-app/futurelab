import { zodResolver } from '@hookform/resolvers/zod'
import { CircleAlert } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { FormProvider, useForm, type DefaultValues, type FieldValues, type Path } from 'react-hook-form'
import type { PlanDoc } from '@/domain/plan'
import type { z } from '@/domain/zod'
import { ConfirmDialog } from '@/shared/ConfirmDialog'
import { useDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { Alert, AlertDescription } from '@/shared/ui/alert'
import { Button } from '@/shared/ui/button'
import { changedElsewhereSince, changePlan, useReadOnly } from '../services/planEditor'
import { useOpenForm } from './openForm'
import { ShowPlan } from './showPlan'

export type ItemKind = 'account' | 'income' | 'expense' | 'property' | 'loan'

/**
 * Why a form closes, when that changes what happens next: it starts again from the latest saved item, another form is
 * about to open, or its item is gone.
 */
export type Closing = 'reload' | 'makeWay' | 'deleted'

/** Marks the reason an item cannot be deleted, so that a field locked for the same reason can point to it. */
export const DELETE_REASON_ID = 'item-delete-reason'

/** What the question before deleting an item says, which a caller can add to. */
export const DELETE_BODY = "The projection updates right away. This can't be undone."

/** `Values` is what the fields hold, and `Parsed` what the schema makes of it. */
export type ItemFormProps<Values extends FieldValues, Item, Parsed = Values> = {
  kind: ItemKind
  existing: Item | null
  /** The revision of the plan the form is opened from, to tell whether another tab has saved since. */
  revision: number
  schema: z.ZodType<Parsed, Values>
  defaultValues: DefaultValues<Values>
  toItem(values: Parsed, id: string): Item
  /** Replaces the item with the same id, or adds it at the end. */
  put(plan: PlanDoc, item: Item): PlanDoc
  remove(plan: PlanDoc, id: string): PlanDoc
  /**
   * Whether something the save would write over is no longer what the form showed. Nothing is then written, also when
   * the person chose to save over the latest version.
   */
  clashes?(latest: PlanDoc, item: Item): boolean
  /** Why the item must stay, which disables deleting it. */
  deleteBlockedReason?: string
  /** What the question before deleting says. */
  deleteBody?: string
  /** The fields, which read the form from its context. */
  children: ReactNode
  onClose(closing?: Closing): void
}

const NOT_SAVED = 'Not saved. Free up device storage, then save again.'

const FIRST_FIELD = 'input:not([tabindex="-1"]), select, textarea, [role="radio"][aria-checked="true"]'

const focusFirstField = (form: HTMLFormElement | null) => form?.querySelector<HTMLElement>(FIRST_FIELD)?.focus()

type ConflictProps = {
  message: string
  saveLabel: string
  discardLabel: string
  disabled: boolean
  onSave(): void
  onDiscard(): void
}

function Conflict({ message, saveLabel, discardLabel, disabled, onSave, onDiscard }: ConflictProps) {
  return (
    <Alert>
      <CircleAlert aria-hidden="true" />
      <AlertDescription className="flex flex-col items-start gap-2 text-foreground">
        <span>{message}</span>
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-9 whitespace-normal"
            onClick={onSave}
            disabled={disabled}
          >
            {saveLabel}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-9 whitespace-normal"
            onClick={onDiscard}
            disabled={disabled}
          >
            {discardLabel}
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  )
}

/**
 * The form of one item of the plan. It saves only when asked, never drops typed text on its own, and asks before the
 * person drops it.
 */
export function ItemForm<
  Values extends FieldValues & { name: string },
  Item extends { id: string; name: string },
  Parsed,
>(props: ItemFormProps<Values, Item, Parsed>) {
  const { kind, existing, schema, defaultValues, toItem, put, remove, deleteBlockedReason, children, onClose } = props
  const { deleteBody = DELETE_BODY, clashes } = props
  const form = useForm<Values, unknown, Parsed>({ resolver: zodResolver(schema), defaultValues })
  const { isDirty, isSubmitting } = form.formState
  // A new item keeps one id, so that saving it twice cannot add it twice.
  const [id] = useState(() => existing?.id ?? crypto.randomUUID())
  const [seen] = useState(props.revision)
  const [conflict, setConflict] = useState<'changed' | 'deleted' | null>(null)
  const [failed, setFailed] = useState(false)
  const [deletion, setDeletion] = useState<'asked' | 'failed' | null>(null)
  /** What discarding the typed changes leads to, while the person is asked. */
  const [discarding, setDiscarding] = useState<{ then(): void } | null>(null)
  const readOnly = useReadOnly()
  const element = useRef<HTMLFormElement>(null)
  const showPlan = useContext(ShowPlan)

  // A dialog that closes as the form opens hands focus back in a microtask, so this one comes after it.
  useEffect(() => queueMicrotask(() => focusFirstField(element.current)), [])

  useDraft(isDirty, () => {
    showPlan()
    focusFirstField(element.current)
  })

  useEffect(() => {
    if (!isDirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isDirty])

  function leave(then: () => void) {
    if (isSubmitting) return
    if (isDirty) setDiscarding({ then })
    else then()
  }

  const cancel = () => leave(() => onClose())

  useOpenForm((then) =>
    leave(() => {
      onClose('makeWay')
      then()
    }),
  )

  /** Removing an item that is not there changes nothing. */
  const holds = (plan: PlanDoc, itemId: string) => JSON.stringify(remove(plan, itemId)) !== JSON.stringify(plan)

  async function write(values: Parsed, overwrite: boolean) {
    if (readOnly) return
    setFailed(false)
    setDeletion(null)
    const item = toItem(values, id)
    const result = await changePlan(
      (latest) => put(latest, item),
      (latest) => (!overwrite && changedElsewhereSince(seen, latest)) || !!clashes?.(latest, item),
    )
    if (result.ok) onClose()
    else if (result.reason === 'conflict' && result.latest) {
      setConflict(existing && !holds(result.latest, existing.id) ? 'deleted' : 'changed')
    } else if (result.reason !== 'readOnly') setFailed(true)
  }

  async function erase() {
    const result = await changePlan((latest) => remove(latest, id))
    if (result.ok) onClose('deleted')
    else setDeletion('failed')
  }

  const save = (overwrite: boolean) => form.handleSubmit((values) => write(values, overwrite))

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      // The dialog this opens would otherwise hear the same key press, and close at once.
      event.stopPropagation()
      // Pressed again before focus has reached the dialog.
      if (discarding) setDiscarding(null)
      else cancel()
    } else if (event.key === 'Enter' && (event.target as Element).matches('input, select, [role="radio"]')) {
      // A radio button or a select would not submit the form by itself.
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  const name = existing?.name ?? (String(form.getValues('name' as Path<Values>) ?? '').trim() || `the new ${kind}`)

  return (
    <>
      <FormProvider {...form}>
        <form
          ref={element}
          noValidate
          aria-label={existing ? `Edit ${existing.name}` : `Add ${kind}`}
          onSubmit={save(false)}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-4 rounded-xl bg-popover p-4 shadow-sm"
        >
          {children}
          {conflict === 'changed' && (
            <Conflict
              message="This plan changed in another tab. Your entry is still here."
              saveLabel="Save over the latest version"
              discardLabel="Discard my changes and reload"
              disabled={isSubmitting || readOnly}
              onSave={() => void save(true)()}
              onDiscard={() => onClose('reload')}
            />
          )}
          {conflict === 'deleted' && (
            <Conflict
              message="This item was deleted in another tab."
              saveLabel="Save it again"
              discardLabel="Discard changes"
              disabled={isSubmitting || readOnly}
              onSave={() => void save(true)()}
              onDiscard={() => onClose()}
            />
          )}
          {failed && <ErrorNotice>{NOT_SAVED}</ErrorNotice>}
          {existing && deletion === 'failed' && <ErrorNotice>{existing.name} was not deleted. Try again.</ErrorNotice>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isSubmitting || readOnly}>
              {isSubmitting ? 'Saving…' : `Save ${kind}`}
            </Button>
            <Button type="button" variant="outline" onClick={cancel} disabled={isSubmitting}>
              Cancel
            </Button>
            {existing && (
              <Button
                type="button"
                variant="link"
                className="ml-auto text-destructive"
                aria-describedby={deleteBlockedReason ? DELETE_REASON_ID : undefined}
                onClick={() => setDeletion('asked')}
                disabled={isSubmitting || readOnly || !!deleteBlockedReason}
              >
                Delete {kind}
              </Button>
            )}
          </div>
          {existing && deleteBlockedReason && (
            <p id={DELETE_REASON_ID} className="text-sm text-muted-foreground">
              {deleteBlockedReason}
            </p>
          )}
        </form>
      </FormProvider>
      {/* Outside the form, so that keys pressed in the dialog do not reach it. */}
      <ConfirmDialog
        open={!!discarding}
        title="Discard your changes?"
        body={`What you typed in ${name} has not been saved.`}
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setDiscarding(null)
          discarding?.then()
        }}
        onCancel={() => setDiscarding(null)}
      />
      {existing && (
        <ConfirmDialog
          open={deletion === 'asked'}
          title={`Delete ${existing.name}?`}
          body={deleteBody}
          confirmLabel={`Delete ${kind}`}
          busyLabel="Deleting…"
          cancelLabel="Keep it"
          destructive
          onConfirm={erase}
          onCancel={() => setDeletion(null)}
        />
      )}
    </>
  )
}
