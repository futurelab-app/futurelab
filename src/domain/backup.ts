import { PLAN_SCHEMA_VERSION, type PlanDoc } from './plan'
import { isNewerFormat, migratePlan } from './planMigrations'
import { MAX_VERSIONS, VERSION_REASONS, type PlanVersion } from './planVersion'
import { z } from './zod'

/** The largest file that is read as a backup. The size is checked before the text is read. */
export const BACKUP_LIMIT_BYTES = 10 * 1024 * 1024

const FORMAT = 'futurelab-backup'
/** Goes up with any change to the file's shape, so that an older app says the file is newer, not damaged. */
const FORMAT_VERSION = 1

/** A file that was cut off no longer parses, and is still known by its first key. */
const STARTS_AS_BACKUP = /^\s*\{\s*"format"\s*:\s*"futurelab-backup"/

const settingsSchema = z.strictObject({
  theme: z.enum(['system', 'light', 'dark']),
  dollarMode: z.enum(['today', 'future']),
})

const head = {
  format: z.literal(FORMAT),
  formatVersion: z.literal(FORMAT_VERSION),
  exportedAt: z.iso.datetime(),
  appVersion: z.string(),
  engineVersion: z.int(),
  plans: z.array(z.unknown()),
}

const versionSchema = z.strictObject({
  savedAt: z.iso.datetime(),
  reason: z.enum(VERSION_REASONS),
  plan: z.unknown(),
})

const fileSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...head,
    kind: z.literal('full'),
    versions: z.array(versionSchema).max(MAX_VERSIONS),
    settings: settingsSchema,
  }),
  z.strictObject({ ...head, kind: z.literal('plan') }),
])

export type BackupSettings = z.infer<typeof settingsSchema>

export type Backup = {
  kind: 'full' | 'plan'
  exportedAt: string
  plans: PlanDoc[]
  versions: PlanVersion[]
  settings: BackupSettings | null
  /** A plan was in an earlier format and has been upgraded. */
  older: boolean
}

export type BackupProblem = 'notBackup' | 'damaged' | 'newer' | 'noPlan'

export type ReadBackup = { ok: true; backup: Backup } | { ok: false; reason: BackupProblem }

type BackupContent = {
  kind: Backup['kind']
  /** Whole records, so that stored ones this version cannot read can still be copied out. */
  plans: readonly unknown[]
  versions: readonly unknown[]
  settings: BackupSettings
  exportedAt: string
  appVersion: string
  engineVersion: number
}

/** Writes what it is given and checks nothing. */
export function encodeBackup({
  kind,
  plans,
  versions,
  settings,
  exportedAt,
  appVersion,
  engineVersion,
}: BackupContent): string {
  const file = { format: FORMAT, formatVersion: FORMAT_VERSION, kind, exportedAt, appVersion, engineVersion, plans }
  return JSON.stringify(kind === 'full' ? { ...file, versions, settings } : file, null, 2)
}

const refused = (reason: BackupProblem): ReadBackup => ({ ok: false, reason })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Looks only at version numbers, because a newer file need not fit this version in any other way. */
function isNewerFile(file: Record<string, unknown>): boolean {
  const { formatVersion } = file
  if (Number.isInteger(formatVersion) && (formatVersion as number) > FORMAT_VERSION) return true
  const versionPlans = listOf(file.versions).map((version) => (isRecord(version) ? version.plan : null))
  return listOf(file.plans).some(isNewerFormat) || versionPlans.some(isNewerFormat)
}

/** The plan in today's format, or null. */
function readPlan(raw: unknown): PlanDoc | null {
  const migrated = migratePlan(raw)
  return migrated.status === 'current' ? migrated.plan : null
}

export function readBackup(text: string): ReadBackup {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return refused(STARTS_AS_BACKUP.test(text) ? 'damaged' : 'notBackup')
  }
  if (!isRecord(file) || file.format !== FORMAT) return refused('notBackup')
  if (isNewerFile(file)) return refused('newer')

  const parsed = fileSchema.safeParse(file)
  if (!parsed.success) return refused('damaged')
  const content = parsed.data

  // One at a time, so that a long list of bad plans is left at the first.
  const plans: PlanDoc[] = []
  let older = false
  for (const raw of content.plans) {
    const plan = readPlan(raw)
    if (!plan) return refused('damaged')
    plans.push(plan)
    older ||= (raw as { schemaVersion: number }).schemaVersion < PLAN_SCHEMA_VERSION
  }
  const versions: PlanVersion[] = []
  for (const { savedAt, reason, plan: raw } of content.kind === 'full' ? content.versions : []) {
    const plan = readPlan(raw)
    if (!plan) return refused('damaged')
    versions.push({ savedAt, reason, plan })
  }

  if (new Set(plans.map((plan) => plan.id)).size < plans.length) return refused('damaged')
  if (plans.length === 0) return refused('noPlan')

  const { kind, exportedAt } = content
  const settings = content.kind === 'full' ? content.settings : null
  return { ok: true, backup: { kind, exportedAt, plans, versions, settings, older } }
}
