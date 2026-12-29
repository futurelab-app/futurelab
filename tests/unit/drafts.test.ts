// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  anyDraftInOtherTabs,
  goToFirstDraft,
  hasDraftHere,
  reloadUnlessDraft,
  useDraft,
  useHasDraft,
} from '@/shared/drafts'
import { fakeLocks } from './fakeLocks'

let locks = fakeLocks()
const reload = vi.fn()
const settled = () => new Promise((resolve) => setTimeout(resolve))

const draft = (active: boolean, goToChange = () => {}) =>
  renderHook((props) => useDraft(props.active, props.goToChange), { initialProps: { active, goToChange } })

beforeEach(() => {
  locks = fakeLocks()
  vi.stubGlobal('navigator', { locks: locks.tab('this') })
  vi.stubGlobal('location', { reload })
})

afterEach(async () => {
  cleanup()
  await settled()
  vi.unstubAllGlobals()
  reload.mockClear()
})

describe('drafts in this tab', () => {
  it('last while the form says so, and end when it goes away', () => {
    const shown = renderHook(() => useHasDraft())
    const form = draft(false)
    expect(hasDraftHere()).toBe(false)

    form.rerender({ active: true, goToChange: () => {} })
    expect(hasDraftHere()).toBe(true)
    shown.rerender()
    expect(shown.result.current).toBe(true)

    form.rerender({ active: false, goToChange: () => {} })
    expect(hasDraftHere()).toBe(false)

    form.rerender({ active: true, goToChange: () => {} })
    form.unmount()
    expect(hasDraftHere()).toBe(false)
  })

  it('lead to the first unsaved entry, by its latest way there', () => {
    const [stale, first, second] = [vi.fn(), vi.fn(), vi.fn()]
    const one = draft(true, stale)
    draft(true, second)
    one.rerender({ active: true, goToChange: first })

    goToFirstDraft()
    expect([stale.mock.calls.length, first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1, 0])

    one.unmount()
    goToFirstDraft()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('stand in the way of a reload', () => {
    reloadUnlessDraft()
    expect(reload).toHaveBeenCalledTimes(1)

    const goToChange = vi.fn()
    draft(true, goToChange)
    reloadUnlessDraft()

    expect(reload).toHaveBeenCalledTimes(1)
    expect(goToChange).toHaveBeenCalledTimes(1)
  })
})

describe('drafts across tabs', () => {
  it('hold one shared lock for as long as the tab has any', async () => {
    const one = draft(true)
    const two = draft(true)
    await settled()
    expect(locks.held).toEqual([{ name: 'futurelab-draft', mode: 'shared', clientId: 'this' }])

    one.unmount()
    await settled()
    expect(locks.held).toHaveLength(1)
    two.unmount()
    await settled()
    expect(locks.held).toEqual([])
  })

  it('leave no lock behind when a draft ends before the lock is granted', async () => {
    draft(true).unmount()
    await settled()

    expect(locks.held).toEqual([])
  })

  it('count only other tabs', async () => {
    draft(true)
    await settled()
    expect(await anyDraftInOtherTabs()).toBe(false)

    const release = locks.draftIn('other')
    await settled()
    expect(await anyDraftInOtherTabs()).toBe(true)

    release()
    await settled()
    expect(await anyDraftInOtherTabs()).toBe(false)
  })

  it('see another tab when this one has no draft, and never count a draft that just ended here', async () => {
    draft(true).unmount()
    expect(await anyDraftInOtherTabs()).toBe(false)

    locks.draftIn('other')
    await settled()
    expect(await anyDraftInOtherTabs()).toBe(true)
  })

  it('are still tracked here, and none reported elsewhere, without Web Locks', async () => {
    vi.stubGlobal('navigator', {})

    draft(true)

    expect(hasDraftHere()).toBe(true)
    expect(await anyDraftInOtherTabs()).toBe(false)
  })
})
