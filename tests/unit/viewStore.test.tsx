import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'futurelab.dollarMode'

/** The hook as a newly opened page has it. */
async function opened() {
  vi.resetModules()
  const { useDollarMode } = await import('@/features/firelab/viewStore')
  return renderHook(() => useDollarMode()).result
}

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the chosen kind of dollars', () => {
  it("is today's dollars on a first visit", async () => {
    expect((await opened()).current[0]).toBe('today')
  })

  it('is remembered', async () => {
    const first = await opened()
    act(() => first.current[1]('future'))

    expect(first.current[0]).toBe('future')
    expect(localStorage.getItem(KEY)).toBe('future')
    expect((await opened()).current[0]).toBe('future')
  })

  it.each(['nominal', 'Future', ''])("is today's dollars when the stored value is %j", async (stored) => {
    localStorage.setItem(KEY, stored)

    expect((await opened()).current[0]).toBe('today')
  })

  it("is today's dollars, and can still be switched, when storage is blocked", async () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)

    const mode = await opened()
    expect(mode.current[0]).toBe('today')

    act(() => mode.current[1]('future'))
    expect(mode.current[0]).toBe('future')
  })

  it('can be set without a screen, as a restore does', async () => {
    vi.resetModules()
    const { setDollarMode, useDollarMode } = await import('@/features/firelab/viewStore')
    const mode = renderHook(() => useDollarMode()).result

    act(() => setDollarMode('future'))

    expect(mode.current[0]).toBe('future')
    expect(localStorage.getItem(KEY)).toBe('future')
  })
})
