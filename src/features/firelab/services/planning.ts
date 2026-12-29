import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { createPlan } from '@/data/planRepository'
import { readPlanForScreen } from '@/data/storageState'
import { monthIndex, toMonthKey } from '@/domain/months'
import { createStarterPlan, type PlanDoc, type StarterAnswers } from '@/domain/plan'
import { simulatePlan, type ProjectionOutcome } from '@/engines/projection/simulate'

export { summarizeProjection } from '@/engines/projection/summary'

export type PlanState = { status: 'loading' } | { status: 'none' } | { status: 'ready'; plan: PlanDoc }

export function usePlan(): PlanState {
  const result = useLiveQuery(async () => ({ plan: await readPlanForScreen() }))
  if (!result || result.plan === undefined) return { status: 'loading' }
  return result.plan ? { status: 'ready', plan: result.plan } : { status: 'none' }
}

export function useProjection(plan: PlanDoc): ProjectionOutcome | { ok: false; reason: 'failed' } {
  return useMemo(() => {
    try {
      return simulatePlan(plan)
    } catch {
      return { ok: false, reason: 'failed' } as const
    }
  }, [plan])
}

/** The month on the device clock, which becomes the start month of a new plan. */
export function currentMonth(): number {
  const now = new Date()
  return monthIndex(now.getFullYear(), now.getMonth() + 1)
}

export async function createPlanFromAnswers(answers: StarterAnswers): Promise<{ ok: boolean }> {
  try {
    await createPlan(createStarterPlan(answers, toMonthKey(currentMonth()), () => crypto.randomUUID()))
    return { ok: true }
  } catch {
    return { ok: false }
  }
}
