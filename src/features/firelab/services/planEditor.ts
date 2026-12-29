import { useSyncExternalStore } from 'react'
import { readPlan, savePlan } from '@/data/planRepository'
import { getStorageState, subscribeStorageState } from '@/data/storageState'
import type { PlanDoc } from '@/domain/plan'

export type ChangeResult =
  | { ok: true }
  | { ok: false; reason: 'conflict'; latest: PlanDoc | null }
  | { ok: false; reason: 'readOnly' | 'failed' }

// The saves this tab has made, by plan and revision. Any other revision came from elsewhere.
const written = new Set<string>()
const saveKey = (plan: PlanDoc, revision: number) => `${plan.id}:${revision}`

// This tab's changes run one at a time, so that they never clash with each other.
let queue: Promise<unknown> = Promise.resolve()

/** Also true once another tab has upgraded the database, though the page stays up. */
function isReadOnly(): boolean {
  const state = getStorageState()
  return state.status !== 'ready' || state.readOnly
}

async function change(
  recipe: (latest: PlanDoc) => PlanDoc,
  conflicts: (latest: PlanDoc) => boolean,
): Promise<ChangeResult> {
  try {
    for (let attempt = 1; ; attempt++) {
      if (isReadOnly()) return { ok: false, reason: 'readOnly' }
      const latest = await readPlan()
      if (!latest) return { ok: false, reason: 'conflict', latest: null }
      if (conflicts(latest)) return { ok: false, reason: 'conflict', latest }
      const result = await savePlan(recipe(latest), latest.revision)
      if (result.ok) {
        written.add(saveKey(result.plan, result.plan.revision))
        return { ok: true }
      }
      // Another tab saved between the read and the write, so one more look is worth it.
      if (result.reason !== 'conflict' || attempt > 1) return result
    }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/**
 * The one way a screen changes the saved plan. `recipe` is applied to the latest stored plan, never to the one on
 * screen, and nothing is saved when `conflicts` sees a clash in it. It resolves once the write has finished.
 */
export function changePlan(
  recipe: (latest: PlanDoc) => PlanDoc,
  conflicts: (latest: PlanDoc) => boolean = () => false,
): Promise<ChangeResult> {
  const result = queue.then(() => change(recipe, conflicts))
  queue = result
  return result
}

/** Whether another tab has saved the plan since `revision`. */
export function changedElsewhereSince(revision: number, latest: PlanDoc): boolean {
  for (let next = revision + 1; next <= latest.revision; next++) {
    if (!written.has(saveKey(latest, next))) return true
  }
  return false
}

export function useReadOnly(): boolean {
  return useSyncExternalStore(subscribeStorageState, isReadOnly)
}

/** The investment return less inflation, as a yearly rate. */
export function returnAboveInflation(plan: PlanDoc): number {
  const { investmentReturn, inflation } = plan.assumptions
  return (1 + investmentReturn.value) / (1 + inflation.value) - 1
}
