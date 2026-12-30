import { useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { PlanDoc } from '@/domain/plan'
import { useDraft } from '@/shared/drafts'
import { changedElsewhereSince, changePlan, planGeneration, useReadOnly } from '../services/planEditor'
import { ShowPlan } from './showPlan'

const SAVE_AFTER_MS = 500
const SAVED_FOR_MS = 2000

export type Check<E> = { ok: true; apply(plan: PlanDoc): PlanDoc } | { ok: false; error: E }

/** How one value of the plan is shown, checked and changed. `T` is what its controls hold. */
export type ValueSpec<T, E = string> = {
  /** The saved value as the controls hold it. */
  text(plan: PlanDoc): T
  /** What is stored for the value, to tell whether it has changed. */
  stored(plan: PlanDoc): string
  check(typed: T, plan: PlanDoc): Check<E>
  /** Puts the default back, for a value that has one. */
  reset?(plan: PlanDoc): PlanDoc
}

/** The saved value that typed text started from, or became. */
type Base<T> = { revision: number; stored: string; text: T }
type Draft<T> = { text: T; reset: boolean }

type State<T> = {
  /** Set while the controls hold text of their own, typed or just saved. */
  draft: Draft<T> | null
  base: Base<T>
  /** Whether the draft has been written. */
  synced: boolean
  focused: boolean
  /** A save is waiting for typing to pause. */
  pending: boolean
  saving: boolean
  /** What the write under way stores. */
  sending: string | null
  /** Whether it is time to say what is wrong with the text. */
  judged: boolean
  failed: 'write' | 'refused' | null
  /** The plan a refused save found, which can be ahead of the one on screen. */
  theirs: PlanDoc | null
  saved: boolean
}

type Context<T, E> = { plan: PlanDoc; spec: ValueSpec<T, E>; readOnly: boolean }

const newest = <T>(state: State<T>, plan: PlanDoc) =>
  state.theirs && state.theirs.revision > plan.revision ? state.theirs : plan

const isDirty = <T>(state: State<T>) => !!state.draft && !state.synced

function checkDraft<T, E>(draft: Draft<T>, plan: PlanDoc, spec: ValueSpec<T, E>): Check<E> {
  return draft.reset ? { ok: true, apply: spec.reset! } : spec.check(draft.text, plan)
}

/** Whether another tab changed this value, to something else than the draft would store. */
function clashes<T, E>(state: State<T>, latest: PlanDoc, spec: ValueSpec<T, E>): boolean {
  const theirs = spec.stored(latest)
  if (theirs === state.base.stored || theirs === state.sending) return false
  if (!changedElsewhereSince(state.base.revision, latest)) return false
  const check = checkDraft(state.draft!, latest, spec)
  return !check.ok || spec.stored(check.apply(latest)) !== theirs
}

function createAutosave<T, E>() {
  let state: State<T> = {
    draft: null,
    base: { revision: 0, stored: '', text: '' as T },
    synced: false,
    focused: false,
    pending: false,
    saving: false,
    sending: null,
    judged: false,
    failed: null,
    theirs: null,
    saved: false,
  }
  let context: Context<T, E>
  let saveTimer: number | undefined
  let savedTimer: number | undefined
  let again = false
  const generation = planGeneration()
  /** Set when the field leaves the page because the plan was replaced. Its text belongs to the old plan. */
  let outdated = false
  const listeners = new Set<() => void>()

  function set(change: Partial<State<T>>) {
    state = { ...state, ...change }
    listeners.forEach((notify) => notify())
  }

  const latest = () => newest(state, context.plan)

  function baseline(plan: PlanDoc): Base<T> {
    return { revision: plan.revision, stored: context.spec.stored(plan), text: context.spec.text(plan) }
  }

  /** A new draft starts from the saved value. Later keys keep the one they started from. */
  function start(): { base: Base<T>; fresh: boolean } {
    const fresh = !isDirty(state)
    const plan = latest()
    // Until the screen catches up with this field's own save, that save is the saved value.
    return { fresh, base: fresh && plan.revision >= state.base.revision ? baseline(plan) : state.base }
  }

  /** Drops the text of a saved draft once the screen shows what was saved. */
  function settle() {
    if (state.draft && state.synced && latest().revision >= state.base.revision) set({ draft: null })
  }

  async function write(draft: Draft<T>, apply: (plan: PlanDoc) => PlanDoc) {
    const { spec } = context
    const from = state.base
    let next = from
    set({ saving: true })

    const result = await changePlan(
      (stored) => {
        const changed = apply(stored)
        next = { revision: stored.revision + 1, stored: spec.stored(changed), text: spec.text(changed) }
        set({ sending: next.stored })
        return changed
      },
      (stored) =>
        spec.stored(stored) !== from.stored &&
        changedElsewhereSince(from.revision, stored) &&
        spec.stored(stored) !== spec.stored(apply(stored)),
    )

    const done = { saving: false, sending: null }
    if (result.ok) {
      const unchanged = state.draft === draft
      set({ ...done, base: next, synced: unchanged, failed: null, theirs: null, saved: unchanged })
      if (unchanged) savedTimer = window.setTimeout(() => set({ saved: false }), SAVED_FOR_MS)
      if (!state.focused) settle()
    } else if (result.reason === 'conflict' && result.latest) {
      set({ ...done, theirs: result.latest, failed: null })
    } else {
      set({ ...done, failed: result.reason === 'readOnly' ? 'refused' : 'write' })
    }

    if (again) {
      again = false
      flush()
    }
  }

  /** Saves the draft now, when it can be saved. */
  function flush() {
    window.clearTimeout(saveTimer)
    if (state.pending) set({ pending: false })
    const { draft } = state
    if (outdated || !draft || state.synced) return
    set({ judged: true })
    // One write at a time, so that each starts from what the last one stored.
    if (state.saving) {
      again = true
      return
    }
    if (context.readOnly) return
    const check = checkDraft(draft, latest(), context.spec)
    if (check.ok && !clashes(state, latest(), context.spec)) void write(draft, check.apply)
  }

  return {
    get: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => void listeners.delete(notify)
    },
    see(next: Context<T, E>) {
      context = next
    },
    type(text: T) {
      const { base, fresh } = start()
      const { ok } = context.spec.check(text, latest())
      window.clearTimeout(saveTimer)
      window.clearTimeout(savedTimer)
      set({
        draft: { text, reset: false },
        base,
        synced: false,
        saved: false,
        failed: null,
        judged: !ok && !fresh && state.judged,
        pending: true,
      })
      saveTimer = window.setTimeout(flush, SAVE_AFTER_MS)
    },
    reset() {
      const { base } = start()
      const text = context.spec.text(context.spec.reset!(latest()))
      window.clearTimeout(savedTimer)
      set({ draft: { text, reset: true }, base, synced: false, saved: false, failed: null, judged: false })
      flush()
    },
    focus() {
      set({ focused: true })
      settle()
    },
    blur() {
      set({ focused: false })
      flush()
      settle()
    },
    flush,
    keepMine() {
      const theirs = latest()
      set({ base: baseline(theirs), theirs, failed: null })
      flush()
    },
    useTheirs() {
      window.clearTimeout(saveTimer)
      set({ draft: null, pending: false, judged: false, failed: null })
    },
    dispose() {
      outdated = generation !== planGeneration()
      flush()
      window.clearTimeout(savedTimer)
    },
  }
}

function describe<T, E>(state: State<T>, { plan, spec, readOnly }: Context<T, E>) {
  const latest = newest(state, plan)
  const { draft, base, focused } = state
  const dirty = isDirty(state)
  // This field's own save that the screen has not caught up with.
  const behind = latest.revision < base.revision
  const savedText = behind ? base.text : spec.text(latest)
  const inUse = !!draft && (behind || (focused && spec.stored(latest) === base.stored))

  const check = dirty ? checkDraft(draft!, latest, spec) : null
  const conflict = dirty && clashes(state, latest, spec)
  const error = check && !check.ok && state.judged ? check.error : undefined
  const failed = dirty && !error && !conflict && !readOnly && state.failed === 'write'
  // Anything else that holds text nobody is typing says that it is not saved.
  const idle = !focused && !state.saving && !state.pending
  const unsaved = dirty && !error && !conflict && !failed && (readOnly || idle || state.failed === 'refused')

  return {
    value: dirty || inUse ? draft!.text : savedText,
    savedText,
    dirty,
    error,
    conflict,
    failed,
    unsaved,
    /** The default has been asked for, and the screen does not show it as saved yet. */
    resetting: !!draft?.reset && (dirty || behind),
    readOnly,
    saved: state.saved,
  }
}

/**
 * Saves one value as it is typed. `controlId` names the control that "Go to the change" focuses.
 * A value counts as a half-finished edit, which holds back an app update, until it is written.
 */
export function useAutosave<T, E>(plan: PlanDoc, spec: ValueSpec<T, E>, controlId: (error?: E) => string) {
  const readOnly = useReadOnly()
  const [autosave] = useState(() => createAutosave<T, E>())
  const state = useSyncExternalStore(autosave.subscribe, autosave.get)
  const showPlan = useContext(ShowPlan)

  useLayoutEffect(() => autosave.see({ plan, spec, readOnly }))

  // A page that is put aside may never run again, so what can be saved is saved at once.
  useEffect(() => {
    const whenHidden = () => {
      if (document.visibilityState === 'hidden') autosave.flush()
    }
    document.addEventListener('visibilitychange', whenHidden)
    window.addEventListener('pagehide', autosave.flush)
    return () => {
      document.removeEventListener('visibilitychange', whenHidden)
      window.removeEventListener('pagehide', autosave.flush)
      autosave.dispose()
    }
  }, [autosave])

  const view = describe(state, { plan, spec, readOnly })
  useDraft(view.dirty, () => {
    showPlan()
    document.getElementById(controlId(view.error))?.focus()
  })

  // A page that is closing does not wait for a write, so the browser asks first. Staying lets the save finish.
  useEffect(() => {
    if (!view.dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      autosave.flush()
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [autosave, view.dirty])

  const { type, reset, focus, blur, flush, keepMine, useTheirs } = autosave
  return { ...view, type, reset, focus, blur, flush, keepMine, useTheirs }
}
