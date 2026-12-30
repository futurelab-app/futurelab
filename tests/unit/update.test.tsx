import { act, render, renderHook, screen } from '@testing-library/react'
import type { RegisterSWOptions } from 'vite-plugin-pwa/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeLocks } from './fakeLocks'

const registration = vi.hoisted(() => ({ options: {} as RegisterSWOptions }))

vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: RegisterSWOptions) => {
    registration.options = options
  },
}))

/** A worker that is installed and waiting, and records what it is asked. */
function waitingWorker() {
  return Object.assign(new EventTarget(), { state: 'installed', postMessage: vi.fn() })
}

let waiting: ReturnType<typeof waitingWorker> | null = null
const update = vi.fn(async () => {})
const channels = new Set<FakeChannel>()

/** Delivers at once to every other channel, as the browser does between tabs. */
class FakeChannel {
  onmessage: (() => void) | null = null
  constructor() {
    channels.add(this)
  }
  postMessage() {
    for (const channel of channels) if (channel !== this) channel.onmessage?.()
  }
}
const askInAnotherTab = () => act(async () => new FakeChannel().postMessage())
const reload = vi.fn()
const added: [EventTarget, string, EventListenerOrEventListenerObject][] = []

/** A fresh copy of the module, as a newly opened tab has. */
async function openTab() {
  vi.resetModules()
  const tab = await import('@/app/update/update')
  tab.startUpdates()
  return tab
}

/** An unsaved entry in the tab opened last. */
async function typeSomething(goToChange = () => {}) {
  const drafts = await import('@/shared/drafts')
  return renderHook(() => drafts.useDraft(true, goToChange))
}

const ready = () => act(async () => registration.options.onNeedRefresh?.())
const takenOver = () => act(async () => registration.options.onNeedReload?.())
const activate = (worker: ReturnType<typeof waitingWorker>) =>
  act(async () => {
    worker.state = 'activated'
    worker.dispatchEvent(new Event('statechange'))
  })

beforeEach(() => {
  waiting = null
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ waiting, update }) },
  })
  vi.stubGlobal('location', { reload })
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  // Listeners would otherwise pile up across tabs, and an earlier tab would answer a later test.
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener, options) => {
      added.push([target, type, listener])
      add(type, listener, options)
    })
  }
})

afterEach(() => {
  for (const [target, type, listener] of added.splice(0)) target.removeEventListener(type, listener)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  reload.mockClear()
  update.mockClear()
  channels.clear()
  Reflect.deleteProperty(navigator, 'locks')
  sessionStorage.clear()
})

describe('updates', () => {
  it('reports offline readiness once the worker has stored the app', async () => {
    const tab = await openTab()
    const { result } = renderHook(() => tab.useOfflineReady())
    expect(result.current).toBe(false)

    act(() => registration.options.onOfflineReady?.())

    expect(result.current).toBe(true)
  })

  it('reports a worker that cannot load, but not missing browser support', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await openTab()

    registration.options.onRegisterError?.(new DOMException('switched off', 'SecurityError'))
    registration.options.onRegisterError?.(new DOMException('not here', 'NotSupportedError'))
    expect(error).not.toHaveBeenCalled()

    const broken = new TypeError('the worker script failed to load')
    registration.options.onRegisterError?.(broken)
    expect(error).toHaveBeenCalledExactlyOnceWith(broken)
  })

  it('stays quiet about a registration cut off by leaving the page', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await openTab()

    window.dispatchEvent(new Event('beforeunload'))
    registration.options.onRegisterError?.(new TypeError('load failed'))

    expect(error).not.toHaveBeenCalled()
  })

  it.each(['pointerdown', 'keydown'])('reports it again once a %s shows that the person stayed', async (use) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await openTab()

    window.dispatchEvent(new Event('beforeunload'))
    window.dispatchEvent(new Event(use))
    registration.options.onRegisterError?.(new TypeError('load failed'))

    expect(error).toHaveBeenCalledOnce()
  })
})

describe('applying an update', () => {
  it('reloads once, however often it is told that the new version took over', async () => {
    waiting = waitingWorker()
    const tab = await openTab()

    await ready()
    await ready()
    await act(() => tab.applyUpdate())
    await activate(waiting)
    await takenOver()
    await takenOver()

    expect(reload).toHaveBeenCalledTimes(1)
    expect(tab.APP_VERSION).not.toBe('')
  })

  it('stays on the page when the new version takes over without anyone asking', async () => {
    waiting = waitingWorker()
    await openTab()
    await ready()

    await activate(waiting)

    expect(reload).not.toHaveBeenCalled()
  })

  it('moves when another tab asks, before the new version takes over', async () => {
    waiting = waitingWorker()
    await openTab()
    await ready()

    await askInAnotherTab()
    expect(reload).not.toHaveBeenCalled()
    await activate(waiting)

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('moves when another tab asks after the new version has already taken over', async () => {
    await openTab()
    await ready()

    await askInAnotherTab()

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('tells the other tabs that the update was asked for', async () => {
    waiting = waitingWorker()
    const tab = await openTab()
    const heard = vi.fn()
    new FakeChannel().onmessage = heard
    await ready()

    await act(() => tab.applyUpdate())

    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('asks the waiting worker once, however often the button is pressed', async () => {
    waiting = waitingWorker()
    const tab = await openTab()
    await ready()

    await act(() => Promise.all([tab.applyUpdate(), tab.applyUpdate()]))

    expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads directly when another tab already applied it', async () => {
    const tab = await openTab()
    await ready()

    await act(() => tab.applyUpdate())

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('says it failed when the new version does not take over in 10 seconds', async () => {
    vi.useFakeTimers()
    waiting = waitingWorker()
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    await ready()
    expect(result.current).toBe('ready')

    await act(() => tab.applyUpdate())
    act(() => vi.advanceTimersByTime(9_999))
    expect(result.current).toBe('updating')
    act(() => vi.advanceTimersByTime(1))

    expect(result.current).toBe('failed')
    expect(reload).not.toHaveBeenCalled()
  })

  it('says it failed even when a check before the worker never answers', async () => {
    vi.useFakeTimers()
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    await ready()
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: () => new Promise(() => {}) },
    })

    act(() => void tab.applyUpdate())
    act(() => vi.advanceTimersByTime(10_000))

    expect(result.current).toBe('failed')
  })

  it('stays put after "Later", even when told again that a version is ready', async () => {
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    await ready()

    act(() => tab.postponeUpdate())
    await ready()

    expect(result.current).toBe('later')
  })

  it('looks for a new version when the page is shown again, and ignores being offline', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    update.mockRejectedValueOnce(new TypeError('offline'))
    await openTab()

    await act(async () => document.dispatchEvent(new Event('visibilitychange')))

    expect(update).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('reloads once per build when part of the app cannot load', async () => {
    await openTab()
    await act(async () => window.dispatchEvent(new Event('vite:preloadError')))
    expect(reload).toHaveBeenCalledTimes(1)

    // The same build after that reload: a file that never loads must not reload the page forever.
    await openTab()
    await act(async () => window.dispatchEvent(new Event('vite:preloadError')))

    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('an unsaved entry', () => {
  function otherTabHasADraft() {
    const locks = fakeLocks()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.tab('this') })
    return locks.draftIn('other')
  }

  it('keeps the page when the new version takes over, and offers the update again afterwards', async () => {
    waiting = waitingWorker()
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    const entry = await typeSomething()
    await ready()

    await takenOver()
    expect(reload).not.toHaveBeenCalled()
    expect(result.current).toBe('ready')

    entry.unmount()
    waiting = null
    await act(() => tab.applyUpdate())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('is not saved over by "Update now": nothing is asked of the worker', async () => {
    waiting = waitingWorker()
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    await ready()
    act(() => tab.postponeUpdate())
    await typeSomething()

    await act(() => tab.applyUpdate())

    expect(waiting.postMessage).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(result.current).toBe('ready')
  })

  it('in another tab holds the update back until it ends', async () => {
    waiting = waitingWorker()
    const release = otherTabHasADraft()
    const tab = await openTab()
    const { result } = renderHook(() => tab.useUpdateState())
    await ready()

    await act(() => tab.applyUpdate())
    expect(result.current).toBe('draftElsewhere')
    expect(waiting.postMessage).not.toHaveBeenCalled()

    release()
    await act(() => tab.applyUpdate())
    expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
  })

  it('typed while the other tabs are being checked still holds the update back', async () => {
    waiting = waitingWorker()
    const tab = await openTab()
    const drafts = await import('@/shared/drafts')
    await ready()

    // Not inside act, which would hold the draft back until the whole update had run.
    const applying = tab.applyUpdate()
    renderHook(() => drafts.useDraft(true, () => {}))
    await applying

    expect(waiting.postMessage).not.toHaveBeenCalled()
  })

  it('is kept when part of the app cannot load, and the one reload is not used up', async () => {
    await openTab()
    const entry = await typeSomething()
    await act(async () => window.dispatchEvent(new Event('vite:preloadError')))
    expect(reload).not.toHaveBeenCalled()

    entry.unmount()
    await act(async () => window.dispatchEvent(new Event('vite:preloadError')))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('the storage notice', () => {
  async function notice(status: 'readOnly' | 'updatedElsewhere') {
    const { StorageNotice } = await import('@/app/storage/StorageNotice')
    return render(<StorageNotice status={status} />)
  }

  it('offers "Update now" for a newer plan once a version is waiting, and "Reload" until then', async () => {
    waiting = waitingWorker()
    await openTab()
    await notice('readOnly')
    expect(screen.getByRole('button')).toHaveTextContent('Reload')

    await ready()

    expect(screen.getByRole('button')).toHaveTextContent('Update now')
    await act(async () => screen.getByRole('button').click())
    expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
  })

  it('does not reload over a draft from the newer-plan notice', async () => {
    const goToChange = vi.fn()
    await openTab()
    await notice('readOnly')
    await typeSomething(goToChange)

    await act(async () => screen.getByRole('button', { name: 'Reload' }).click())

    expect(reload).not.toHaveBeenCalled()
    expect(goToChange).toHaveBeenCalledTimes(1)
  })

  it('says what cannot be saved after an upgrade elsewhere, and reloads when asked to', async () => {
    await openTab()
    await notice('updatedElsewhere')
    expect(screen.getByText('Reload to continue.')).toBeInTheDocument()

    await typeSomething()

    expect(
      screen.getByText("Changes not saved in this tab can't be saved. Copy what you need, then reload."),
    ).toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Reload' }).click())
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
