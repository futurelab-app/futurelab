import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { closeBackupDialog, openBackupDialog, useBackupDialog, type BackupRequest } from '@/app/backup/backupDialogs'
import { PreviewDialog, type Comparison } from '@/app/backup/PreviewDialog'
import { announceReplacement, HELD, heldBack, type Held } from '@/features/firelab/services/replacement'
import { closeSettings, openSettings, useSettings } from '@/app/settings/settingsOpen'
import { readVersions } from '@/data/versionRepository'
import type { PlanVersion } from '@/domain/planVersion'
import { useReadOnly } from '@/features/firelab/services/planEditor'
import { netWorthAtStart } from '@/features/firelab/services/planPreview'
import { goToFirstDraft } from '@/shared/drafts'
import { ErrorNotice } from '@/shared/ErrorNotice'
import { formatDate, formatDateTime } from '@/shared/format'
import { Button } from '@/shared/ui/button'
import { Skeleton } from '@/shared/ui/skeleton'

const REASONS: Record<PlanVersion['reason'], string> = {
  restore: 'Before restoring a backup',
  restart: 'Before updating balances',
  startOver: 'Before starting over',
  recovery: 'Before recovering a version',
}

type Openable = Extract<BackupRequest, { kind: 'recover' }>['version']

const list = () => readVersions().catch(() => 'failed' as const)

/** What the Earlier versions section of Settings holds. */
export function VersionsSection() {
  const versions = useLiveQuery(list)
  const readOnly = useReadOnly()
  const fromStarter = useSettings((state) => state.fromStarter)
  const [held, setHeld] = useState<{ seq: number; why: Held } | null>(null)

  async function view(version: Openable) {
    const why = await heldBack(fromStarter)
    if (why) return setHeld({ seq: version.seq, why })
    setHeld(null)
    const opener = fromStarter ? '[data-open-versions]' : '[data-settings-trigger]'
    // Settings closes first, so that only one dialog is open at a time.
    closeSettings(() =>
      openBackupDialog({ kind: 'recover', version, fromStarter }, () => document.querySelector<HTMLElement>(opener)),
    )
  }

  return (
    <>
      <p>The app keeps the last 10, counting any added from a backup. The oldest is dropped.</p>
      {versions === undefined && (
        <div aria-busy="true" className="flex w-full flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}
      {versions === 'failed' && (
        <ErrorNotice>Earlier versions couldn't be read. Your current plan is unaffected.</ErrorNotice>
      )}
      {Array.isArray(versions) && versions.length === 0 && (
        <p>No earlier versions yet. One is kept before a restore, a balance update or starting over.</p>
      )}
      {Array.isArray(versions) && versions.length > 0 && (
        <ul className="flex w-full flex-col divide-y">
          {versions.map(({ seq, savedAt, reason, plan }) => (
            <li key={seq} className="flex flex-col items-start gap-1 py-3 first:pt-0 last:pb-0">
              <p className="font-semibold tabular-nums">{formatDateTime(savedAt)}</p>
              <p className="text-sm text-muted-foreground">{REASONS[reason]}</p>
              {plan ? (
                <>
                  <p className="text-sm tabular-nums">Net worth {netWorthAtStart(plan)}, before tax</p>
                  <Button
                    variant="outline"
                    aria-label={`View version from ${formatDateTime(savedAt)}`}
                    onClick={() => void view({ seq, savedAt, reason, plan })}
                    disabled={readOnly}
                  >
                    View
                  </Button>
                </>
              ) : (
                <p className="text-sm">Can't be opened by this version.</p>
              )}
              {held?.seq === seq && <ErrorNotice>{HELD[held.why]}</ErrorNotice>}
              {held?.seq === seq && held.why === 'here' && (
                <Button variant="outline" onClick={() => closeSettings(goToFirstDraft)}>
                  Go to the change
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** For the starter form, which shows it only while there is something to open. */
export function OpenVersionsButton() {
  const versions = useLiveQuery(list)
  if (!Array.isArray(versions) || versions.length === 0) return null

  return (
    <Button
      data-open-versions
      variant="outline"
      className="h-auto min-h-9 self-start py-1 whitespace-normal"
      onClick={() => openSettings('versions', true)}
    >
      Open earlier versions
    </Button>
  )
}

function recoverComparison({ plan }: Openable, fromStarter: boolean): Comparison {
  return {
    column: 'Earlier version',
    plan,
    date: { label: 'Last changed', value: plan.changedAt ? formatDate(plan.changedAt) : 'Not recorded' },
    versions: null,
    notes: [],
    lines: () => [],
    reason: 'recovery',
    labels: {
      confirm: 'Recover this version',
      confirmWithoutPlan: 'Recover this version',
      busy: 'Recovering…',
      failed: 'Not recovered. Your data is unchanged. Free up device storage, then try again.',
      readOnly: 'Update FutureLab to recover a version.',
    },
    fromStarter,
    takeFocus: true,
    onReplaced(previous, replaced) {
      announceReplacement(previous, replaced, { text: 'Earlier version recovered.', label: 'Undo' })
    },
  }
}

/** The dialog that "View" on an earlier version opens. */
export function RecoverDialog() {
  const { request, open, serial, returnFocus } = useBackupDialog()

  // A page that goes, as when the data is deleted in another tab, takes its dialog with it.
  useEffect(() => closeBackupDialog, [])

  if (request?.kind !== 'recover') return null
  return (
    <PreviewDialog
      key={serial}
      open={open}
      title="Recover a version"
      comparison={recoverComparison(request.version, request.fromStarter)}
      onClose={closeBackupDialog}
      returnFocus={returnFocus}
    />
  )
}
