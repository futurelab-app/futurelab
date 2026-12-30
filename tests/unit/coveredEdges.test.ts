// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coverEdge } from '@/shared/coveredEdges'

let dock: HTMLElement
let button: HTMLElement
let uncover: () => void

const passing = () => 'passThrough' in dock.dataset
const fire = (target: Element, type: string, mouseButton = 0) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: mouseButton }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  document.body.innerHTML = '<button id="page"></button><div id="dock"><button id="bar"></button></div>'
  button = document.getElementById('page')!
  dock = document.getElementById('dock')!
  uncover = coverEdge('bottom', dock)
})

afterEach(() => {
  uncover()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a press while something is at the bottom', () => {
  it('goes through the block until its click', () => {
    fire(button, 'pointerdown')
    expect(passing()).toBe(true)

    fire(button, 'pointerup')
    expect(passing()).toBe(true)
    fire(button, 'click')
    expect(passing()).toBe(false)
  })

  it('ends a moment after a release that no click follows', () => {
    fire(button, 'pointerdown')
    fire(button, 'pointercancel')

    vi.advanceTimersByTime(399)
    expect(passing()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(passing()).toBe(false)
  })

  it('leaves alone a press on the block itself, and one with another mouse button', () => {
    fire(document.getElementById('bar')!, 'pointerdown')
    expect(passing()).toBe(false)

    fire(button, 'pointerdown', 2)
    expect(passing()).toBe(false)
  })
})
