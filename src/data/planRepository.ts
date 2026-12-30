import { planSchema, type PlanDoc } from '@/domain/plan'
import { isNewerFormat, migratePlan } from '@/domain/planMigrations'
import { MAX_VERSIONS, newestVersions, type PlanVersion } from '@/domain/planVersion'
import { db, isNewerDatabase } from './db'

export type SaveResult =
  | { ok: true; plan: PlanDoc }
  | { ok: false; reason: 'conflict'; latest: PlanDoc | null }
  | { ok: false; reason: 'readOnly' | 'failed' }

/** `kept` numbers the copy of the replaced plan among the earlier versions, when there was one to replace. */
export type ReplaceResult = { ok: true; plan: PlanDoc; kept: number | null } | Extract<SaveResult, { ok: false }>

export type Replacement = {
  reason: PlanVersion['reason']
  /** The plan that was looked at when the replacement was decided on. */
  expected: { id: string; revision: number } | null
  addVersions?: readonly PlanVersion[]
}

class PlanFormatError extends Error {
  override name = 'PlanFormatError'
}

const timeNow = () => new Date().toISOString()

// Not awaited, because a browser may ask the user first. A refusal changes nothing.
const askToKeepData = () => void navigator.storage?.persist?.().catch(() => {})

/** Creates the first plan. It rejects when one is already stored or the database is from a newer version. */
export async function createPlan(plan: PlanDoc): Promise<void> {
  const valid = planSchema.parse({ ...plan, changedAt: timeNow() })
  // Counted in the same transaction, so two tabs cannot each create a plan.
  await db.transaction('rw', db.plans, async () => {
    if (isNewerDatabase() || (await db.plans.count()) > 0) throw new Error('A plan cannot be created here.')
    await db.plans.add(valid)
  })
  askToKeepData()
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
    const plan = planSchema.parse({ ...next, revision: expectedRevision + 1, changedAt: timeNow() })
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

/** Adds what is not stored yet, so that restoring the same backup twice does not fill the list with repeats. */
async function addVersionsOnce(versions: readonly PlanVersion[]): Promise<void> {
  const key = ({ savedAt, reason, plan }: PlanVersion) => {
    const current = migratePlan(plan)
    return JSON.stringify([savedAt, reason, current.status === 'current' ? current.plan : plan])
  }
  const stored = new Set((await db.versions.toArray()).map(key))
  const missing = versions.filter((version) => {
    const id = key(version)
    if (stored.has(id)) return false
    stored.add(id)
    return true
  })
  // Last one first, so that versions saved at the same time are read back in the order they came in.
  await db.versions.bulkAdd(missing.reverse())
}

async function dropOldVersions(kept: number | null): Promise<void> {
  const rows = await db.versions.reverse().toArray()
  // The copy just made stays whatever its date, because a backup can hold dates later than this device's clock.
  const others = rows.filter((row) => row.seq !== kept)
  const stay = new Set(newestVersions(others, kept === null ? MAX_VERSIONS : MAX_VERSIONS - 1))
  await db.versions.bulkDelete(others.filter((row) => !stay.has(row)).map((row) => row.seq))
}

/**
 * Puts `incoming` in the place of the stored plan and keeps that one as an earlier version. Either all of it is
 * written or none of it, and nothing is when the stored plan is no longer the `expected` one.
 */
export async function replacePlan(
  incoming: PlanDoc,
  { reason, expected, addVersions = [] }: Replacement,
): Promise<ReplaceResult> {
  try {
    const next = planSchema.parse(incoming)
    // Built field by field: a number that a version carries from elsewhere would clash with a stored one.
    const added = addVersions.map(({ savedAt, reason, plan }) => ({ savedAt, reason, plan: planSchema.parse(plan) }))
    // Only database calls inside: waiting for anything else would end the transaction early.
    const result = await db.transaction('rw', db.plans, db.versions, async (): Promise<ReplaceResult> => {
      const stored = await db.plans.toCollection().first()
      if (isNewerDatabase() || isNewerFormat(stored)) return { ok: false, reason: 'readOnly' }
      const current = stored === undefined ? null : migratePlan(stored)
      if (current?.status === 'unreadable') return { ok: false, reason: 'failed' }
      const old = current?.plan ?? null
      if (old?.id !== expected?.id || old?.revision !== expected?.revision) {
        return { ok: false, reason: 'conflict', latest: old }
      }

      const now = timeNow()
      const kept = old && (await db.versions.add({ savedAt: now, reason, plan: old }))
      await addVersionsOnce(added)
      await dropOldVersions(kept)
      // The revision goes on from the stored one, never from the incoming plan, so that open forms see the change.
      const plan = { ...next, revision: (old?.revision ?? 0) + 1, changedAt: now }
      await db.plans.clear()
      await db.plans.add(plan)
      return { ok: true, plan, kept }
    })
    if (result.ok && result.kept === null) askToKeepData()
    return result
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
