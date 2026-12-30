import type { PlanDoc } from '@/domain/plan'
import { afterPendingDeletion, db, isNewerDatabase, watchDatabase } from './db'
import { readStoredPlan } from './planRepository'

export type StorageState =
  | { status: 'opening' }
  | { status: 'ready'; readOnly: boolean }
  | { status: 'unavailable'; detail: string }
  | { status: 'unreadable'; detail: string }
  | { status: 'blocked' }
  | { status: 'updatedElsewhere' }
  | { status: 'deletedElsewhere' }

// Errors that mean the browser gives no storage. Any other failure is about the stored data itself.
const NO_STORAGE = [
  'SecurityError',
  'InvalidStateError',
  'NotAllowedError',
  'NotSupportedError',
  'MissingAPIError',
  'OpenFailedError',
  'QuotaExceededError',
  'UnknownError',
]

const listeners = new Set<() => void>()
let state: StorageState = { status: 'opening' }
// Undefined until a read succeeds, which keeps "nothing was read" apart from "there is no plan".
let lastPlan: PlanDoc | null | undefined
let opening: Promise<void> | null = null
let deletingHere = false
let deletingElsewhere = false

export const getStorageState = (): StorageState => state

export function subscribeStorageState(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

// Once another tab upgrades or deletes the database, this one stays closed until it is reloaded.
const closedElsewhere = () =>
  deletingElsewhere || state.status === 'updatedElsewhere' || state.status === 'deletedElsewhere'

function show(next: StorageState): void {
  state = next
  listeners.forEach((listener) => listener())
}

// While this tab deletes, its own closed connection says nothing about the stored data.
function change(next: StorageState): void {
  if (!closedElsewhere() && !deletingHere) show(next)
}

/** The deletion is only asked for here, and a tab can hold it up, so nothing is claimed until it has run. */
function deletedByAnotherTab(): void {
  change({ status: 'opening' })
  deletingElsewhere = true
  const report = () => {
    deletingElsewhere = false
    change({ status: 'deletedElsewhere' })
  }
  void afterPendingDeletion().then(report, report)
}

watchDatabase({
  upgraded: () => change({ status: 'updatedElsewhere' }),
  deleted: deletedByAnotherTab,
  blocked: () => change({ status: 'blocked' }),
})

// Only the name, because an error message can quote what was stored.
const errorName = (error: unknown) => (error as Error | null)?.name ?? 'UnknownError'

function reportFailure(error: unknown): void {
  const detail = errorName(error)
  change({ status: NO_STORAGE.includes(detail) ? 'unavailable' : 'unreadable', detail })
}

/** Read at startup and again later, because the browser can reopen the database after another version changed it. */
async function read(): Promise<{ plan: PlanDoc | null; readOnly: boolean }> {
  const stored = await readStoredPlan()
  const newerDatabase = isNewerDatabase()
  // A newer version may keep its plan somewhere else, so finding none here does not mean there is none.
  if (!stored && newerDatabase) throw Object.assign(new Error(), { name: 'NewerDatabaseError' })
  return { plan: stored?.plan ?? null, readOnly: newerDatabase || !!stored?.newer }
}

async function load(): Promise<void> {
  try {
    await db.open()
  } catch (error) {
    reportFailure(error)
    return
  }
  try {
    const { plan, readOnly } = await read()
    lastPlan = plan
    change({ status: 'ready', readOnly })
  } catch (error) {
    reportFailure(error)
  }
}

export function openStorage(): Promise<void> {
  opening ??= load().finally(() => (opening = null))
  return opening
}

/** Before this tab's own attempt to delete. `reopenAfterDeletion` has to follow, whatever comes of it. */
export async function closeForDeletion(): Promise<void> {
  // Closing during a load can leave its connection open.
  await opening
  deletingHere = true
  db.close()
}

export function retryStorage(): Promise<void> {
  db.close()
  return openStorage()
}

/** After this tab's own attempt to delete. Once the data is gone, nothing held or heard before still applies. */
export async function reopenAfterDeletion(deleted: boolean): Promise<void> {
  deletingHere = false
  if (deleted) {
    lastPlan = undefined
    show({ status: 'opening' })
  } else if (closedElsewhere()) return
  await openStorage()
}

/** One failed read can pass, and reporting it would take the page and any text typed there off the screen. */
const readAgainIfStorageFails = () =>
  read().catch((error: unknown) => {
    if (NO_STORAGE.includes(errorName(error))) return read()
    throw error
  })

/** The plan for the screens. A failed read changes the state and never looks like an empty app. */
export async function readPlanForScreen(): Promise<PlanDoc | null | undefined> {
  if (closedElsewhere()) return lastPlan
  try {
    const { plan, readOnly } = await readAgainIfStorageFails()
    // Deleting here starts over, so a plan that has gone was deleted by another tab.
    // A page that the browser set aside for going back hears of that in no other way.
    if (lastPlan && !plan) {
      db.close()
      change({ status: 'deletedElsewhere' })
      return lastPlan
    }
    lastPlan = plan
    if (readOnly && state.status === 'ready' && !state.readOnly) change({ status: 'ready', readOnly })
  } catch (error) {
    reportFailure(error)
  }
  return lastPlan
}

export const hasPlanOnScreen = (): boolean => !!lastPlan
