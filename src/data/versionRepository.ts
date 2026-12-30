import type { PlanDoc } from '@/domain/plan'
import { migratePlan } from '@/domain/planMigrations'
import { newestVersions, type PlanVersion } from '@/domain/planVersion'
import { db } from './db'

/** A version without a plan cannot be opened by this app. */
export type StoredVersion = Omit<PlanVersion, 'plan'> & { seq: number; plan: PlanDoc | null }

/** Newest first. */
export async function readVersions(): Promise<StoredVersion[]> {
  const rows = await db.versions.reverse().toArray()
  return newestVersions(rows, rows.length).map(({ seq, savedAt, reason, plan }) => {
    const current = migratePlan(plan)
    return { seq, savedAt, reason, plan: current.status === 'current' ? current.plan : null }
  })
}
