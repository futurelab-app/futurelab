// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { starter } from './plans'
import { closeAndDeleteAll, tab } from './tabs'

const KEY = 'futurelab.dataExplained'

const starterPlan = () => starter({ cashCents: 1_000_000, yearlySpendingCents: 1_200_000 })

/** A newly loaded tab that shows a saved plan. */
async function withPlan() {
  const app = await tab()
  const editor = await import('@/features/firelab/services/planEditor')
  const questions = await import('@/features/firelab/startOver')
  await app.createPlan(starterPlan())
  await app.openStorage()
  const open = renderHook(() => questions.useStartingOver()).result
  return { ...app, ...editor, ...questions, open }
}

/** The answer as a newly opened page has it. */
async function answer() {
  vi.resetModules()
  return import('@/app/dataExplained')
}

beforeEach(() => localStorage.clear())

afterEach(async () => {
  vi.restoreAllMocks()
  await closeAndDeleteAll()
})

describe('the first questions over a plan', () => {
  it('are closed until starting over is chosen', async () => {
    const app = await withPlan()

    expect(app.open.current).toBe(false)
    act(() => app.startOver())
    expect(app.open.current).toBe(true)
  })

  it('close again when the plan is kept', async () => {
    const app = await withPlan()

    act(() => app.startOver())
    act(() => app.stopStartingOver())

    expect(app.open.current).toBe(false)
  })

  it('stay open through a change of the plan', async () => {
    const app = await withPlan()
    act(() => app.startOver())

    await act(() => app.changePlan((plan) => ({ ...plan, leftover: null })))

    expect(app.open.current).toBe(true)
  })

  it('close once the plan is replaced', async () => {
    const app = await withPlan()
    act(() => app.startOver())
    const { id, revision } = (await app.readPlan())!

    await act(() => app.replaceCurrentPlan(starterPlan(), { reason: 'startOver', expected: { id, revision } }))

    expect(app.open.current).toBe(false)
  })
})

describe('the answer to the explanation', () => {
  it('is not there on a first visit', async () => {
    expect((await answer()).isDataExplained()).toBe(false)
  })

  it('is remembered, until everything is reset', async () => {
    ;(await answer()).markDataExplained()

    const later = await answer()
    expect(later.isDataExplained()).toBe(true)
    expect(localStorage.getItem(KEY)).not.toBeNull()

    // Deleting all data removes FutureLab's keys and then resets what is held in memory.
    localStorage.removeItem(KEY)
    later.resetDataExplained()
    expect(later.isDataExplained()).toBe(false)
  })

  it('counts as given while storage cannot be read', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Refused.', 'SecurityError')
    })

    expect((await answer()).isDataExplained()).toBe(true)
  })

  it('lasts for the visit when storage will not keep it', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full.', 'QuotaExceededError')
    })
    const page = await answer()

    page.markDataExplained()

    expect(page.isDataExplained()).toBe(true)
    expect(localStorage.getItem(KEY)).toBeNull()
    page.resetDataExplained()
    expect(page.isDataExplained()).toBe(false)
  })
})
