import { openingBalanceCents, PLAN_SCHEMA_VERSION, planSchema, type Account, type PlanDoc } from './plan'

export type MigratedPlan =
  { status: 'current'; plan: PlanDoc } | { status: 'newer'; plan: PlanDoc } | { status: 'unreadable' }

type Stored = Record<string, unknown>

const isRecord = (value: unknown): value is Stored =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Adds fields to every record of a list. Anything else is passed on as it is, for parsing to refuse. */
const addTo = (list: unknown, fields: Stored) =>
  Array.isArray(list) ? list.map((item: unknown) => (isRecord(item) ? { ...item, ...fields } : item)) : list

/** The first format had one type of cash account. */
const FORMAT_1_CASH = 'cash'

/** The balance of the account that receives income, which the first format kept nowhere else. */
function firstCashCents(accounts: unknown): unknown {
  const cash = Array.isArray(accounts)
    ? accounts.find((item) => isRecord(item) && item.type === FORMAT_1_CASH)
    : undefined
  return cash && openingBalanceCents(cash as Account)
}

// STEPS[n] turns format n into format n + 1. A new format cannot load older plans until its step is here.
const STEPS: Partial<Record<number, (plan: Stored) => Stored>> = {
  1: (plan) => ({
    ...plan,
    schemaVersion: 2,
    changedAt: null,
    accounts: addTo(plan.accounts, { balanceMonth: null }),
    incomes: addTo(plan.incomes, { payMonth: null }),
    expenses: addTo(plan.expenses, { payMonth: null }),
    cashToKeep: { value: firstCashCents(plan.accounts), source: 'default' },
    contributions: [],
    leftover: null,
    loans: [],
    properties: [],
  }),
}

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
