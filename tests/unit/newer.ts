import { PLAN_SCHEMA_VERSION } from '@/domain/plan'

/** A plan format this app does not know yet. */
export const NEWER_FORMAT = PLAN_SCHEMA_VERSION + 1
/** A native database version far above the one this app opens. */
export const NEWER_DATABASE = 30
