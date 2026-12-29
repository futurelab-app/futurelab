import { PLAN_SCHEMA_VERSION, planSchema, type PlanDoc } from './plan'

export type MigratedPlan =
  { status: 'current'; plan: PlanDoc } | { status: 'newer'; plan: PlanDoc } | { status: 'unreadable' }

type Stored = Record<string, unknown>

// STEPS[n] turns format n into format n + 1. A new format cannot load older plans until its step is here.
const STEPS: Partial<Record<number, (plan: Stored) => Stored>> = {}

function formatOf(raw: unknown): number | null {
  const format = (raw as Stored | null | undefined)?.schemaVersion
  return typeof format === 'number' && Number.isInteger(format) ? format : null
}

export function isNewerFormat(raw: unknown): boolean {
  return (formatOf(raw) ?? 0) > PLAN_SCHEMA_VERSION
}

/** A newer plan that still fits is returned in today's format, to be shown and never saved. */
export function migratePlan(raw: unknown): MigratedPlan {
  const format = formatOf(raw)
  if (format === null) return { status: 'unreadable' }

  const newer = format > PLAN_SCHEMA_VERSION
  let plan = raw as Stored
  if (newer) plan = { ...plan, schemaVersion: PLAN_SCHEMA_VERSION }
  for (let from = format; from < PLAN_SCHEMA_VERSION; from++) {
    const step = STEPS[from]
    if (!step) return { status: 'unreadable' }
    plan = step(plan)
  }

  const parsed = planSchema.safeParse(plan)
  return parsed.success ? { status: newer ? 'newer' : 'current', plan: parsed.data } : { status: 'unreadable' }
}
