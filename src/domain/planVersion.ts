import type { PlanDoc } from './plan'

export const VERSION_REASONS = ['restore', 'restart', 'startOver', 'recovery'] as const
export const MAX_VERSIONS = 10

/** A plan as it was before something replaced it. */
export type PlanVersion = {
  savedAt: string
  reason: (typeof VERSION_REASONS)[number]
  plan: PlanDoc
}

/** Newest first. Versions saved at the same time keep the order they came in. */
export function newestVersions<T extends PlanVersion>(versions: readonly T[], max: number): T[] {
  return [...versions].sort((a, b) => b.savedAt.localeCompare(a.savedAt)).slice(0, max)
}
