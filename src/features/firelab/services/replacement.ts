import type { PlanDoc } from '@/domain/plan'
import { anyDraftInOtherTabs, hasDraftHere } from '@/shared/drafts'
import { dismissNotice, showNotice, type Notice } from '@/shared/notices'
import { replaceCurrentPlan } from './planEditor'

export type Held = 'here' | 'elsewhere'

export const HELD: Record<Held, string> = {
  here: 'Save or discard your changes first.',
  elsewhere: 'Another FutureLab tab has unsaved changes. Save them there first.',
}

/**
 * The unsaved entry that holds a replacement back. `ignoreHere` is for one that starts on the starter form, whose
 * typed answers the person is choosing it over.
 */
export async function heldBack(ignoreHere: boolean): Promise<Held | null> {
  if (!ignoreHere && hasDraftHere()) return 'here'
  return (await anyDraftInOtherTabs()) ? 'elsewhere' : null
}

async function undo(previous: PlanDoc, replaced: PlanDoc, offer: Notice, undone?: () => void): Promise<void> {
  const held = await heldBack(false)
  if (held) return showNotice({ ...offer, text: HELD[held] })
  const { id, revision } = replaced
  const result = await replaceCurrentPlan(previous, { reason: 'recovery', expected: { id, revision } })
  if (result.ok) {
    undone?.()
    return dismissNotice()
  }
  if (result.reason === 'conflict') {
    return showNotice({ text: 'Your plan changed since. Recover it from Earlier versions in Settings.', undo: null })
  }
  showNotice({ ...offer, text: 'Not undone. Your data is unchanged. Free up device storage, then try again.' })
}

/** Says what was replaced, and offers the way back when there was a plan before. `undone` puts back what else changed. */
export function announceReplacement(
  previous: PlanDoc | null,
  replaced: PlanDoc,
  { text, label, undone }: { text: string; label: string; undone?: () => void },
): void {
  if (!previous) return showNotice({ text, undo: null })
  const offer: Notice = { text, undo: { label, run: () => undo(previous, replaced, offer, undone) } }
  showNotice(offer)
}
