import { planSchema, type PlanDoc } from '@/domain/plan'
import { isNewerFormat, migratePlan } from '@/domain/planMigrations'
import { db, isNewerDatabase } from './db'

export type SaveResult =
  | { ok: true; plan: PlanDoc }
  | { ok: false; reason: 'conflict'; latest: PlanDoc | null }
  | { ok: false; reason: 'readOnly' | 'failed' }

class PlanFormatError extends Error {
  override name = 'PlanFormatError'
}

/** Creates the first plan. It rejects when one is already stored or the database is from a newer version. */
export async function createPlan(plan: PlanDoc): Promise<void> {
  const valid = planSchema.parse(plan)
  // Counted in the same transaction, so two tabs cannot each create a plan.
  await db.transaction('rw', db.plans, async () => {
    if (isNewerDatabase() || (await db.plans.count()) > 0) throw new Error('A plan cannot be created here.')
    await db.plans.add(valid)
  })
  // Not awaited, because a browser may ask the user first. A refusal changes nothing.
  void navigator.storage?.persist?.().catch(() => {})
}

/** Throws when a stored plan does not match the format, so that it is never replaced. */
export async function readStoredPlan(): Promise<{ plan: PlanDoc; newer: boolean } | null> {
  const stored = await db.plans.toCollection().first()
  if (stored === undefined) return null
  const result = migratePlan(stored)
  if (result.status === 'unreadable') throw new PlanFormatError()
  return { plan: result.plan, newer: result.status === 'newer' }
}

export async function readPlan(): Promise<PlanDoc | null> {
  return (await readStoredPlan())?.plan ?? null
}

export async function savePlan(next: PlanDoc, expectedRevision: number): Promise<SaveResult> {
  try {
    const plan = planSchema.parse({ ...next, revision: expectedRevision + 1 })
    // The checks and the write share one transaction, so no other tab can save in between.
    return await db.transaction('rw', db.plans, async (): Promise<SaveResult> => {
      const stored = await db.plans.get(plan.id)
      if (isNewerDatabase() || isNewerFormat(stored)) return { ok: false, reason: 'readOnly' }
      if (stored === undefined) return { ok: false, reason: 'conflict', latest: null }
      const current = migratePlan(stored)
      if (current.status === 'unreadable') return { ok: false, reason: 'failed' }
      if (current.plan.revision !== expectedRevision) return { ok: false, reason: 'conflict', latest: current.plan }
      await db.plans.put(plan)
      return { ok: true, plan }
    })
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
