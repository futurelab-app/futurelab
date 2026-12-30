import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { starter } from './plans'
import { closeAndDeleteAll, tab } from './tabs'

const INFLATION = 'Inflation per year'

/** One turn of the event loop, which lets the database and the screen move, running only timers that are due now. */
const turn = () =>
  act(async () => {
    await new Promise<void>((resolve) => void setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  })

const settle = async () => {
  for (let attempt = 0; attempt < 50; attempt++) await turn()
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

afterEach(async () => {
  vi.useRealTimers()
  await closeAndDeleteAll()
})

it('a value still being typed is not written over the plan that replaces this one', async () => {
  const app = await tab()
  const plan = starter({ cashCents: 10_000_000, yearlySpendingCents: 2_400_000 })
  await app.createPlan(plan)
  await app.openStorage()
  const { Assumptions } = await import('@/features/firelab/plan/Assumptions')
  const { usePlan } = await import('@/features/firelab/services/planning')
  const { replaceCurrentPlan, usePlanGeneration } = await import('@/features/firelab/services/planEditor')

  // Remounts the fields for a replaced plan, as the page does.
  function Screen() {
    const state = usePlan()
    const generation = usePlanGeneration()
    return state.status === 'ready' ? <Assumptions key={generation} plan={state.plan} /> : null
  }

  render(<Screen />)
  const field = () => screen.queryByLabelText<HTMLInputElement>(INFLATION)
  while (!field()) await turn()
  await act(async () => field()!.focus())
  fireEvent.change(field()!, { target: { value: '9' } })

  await act(async () => {
    const result = await replaceCurrentPlan(
      { ...plan, assumptions: { ...plan.assumptions, inflation: { value: 0.04, source: 'entered' } } },
      { reason: 'restore', expected: { id: plan.id, revision: 1 } },
    )
    expect(result.ok).toBe(true)
  })
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  await settle()

  const stored = (await app.readPlan())!
  expect([stored.assumptions.inflation.value, stored.revision]).toEqual([0.04, 2])
  expect(field()!.value).toBe('4')
})
