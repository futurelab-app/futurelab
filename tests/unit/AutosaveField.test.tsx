import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanDoc } from '@/domain/plan'
import { NEWER_DATABASE } from './newer'
import { starter } from './plans'
import { closeAndDeleteAll, connect, done, tab } from './tabs'

const RETURN = 'Investment return per year'
const INFLATION = 'Inflation per year'
const SALARY = 'Salary growth per year'
const NOT_SAVED = 'Not saved. Device storage may be full.'
const ELSEWHERE = 'This value changed in another tab.'

/** One turn of the event loop, which lets the database and the screen move, running only timers that are due now. */
const turn = () =>
  act(async () => {
    await new Promise<void>((resolve) => void setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  })

async function until(check: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 500; attempt++) {
    await turn()
    if (await check()) return
  }
  throw new Error('It never happened.')
}

const settle = async () => {
  for (let attempt = 0; attempt < 50; attempt++) await turn()
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** A tab showing the assumptions of a saved plan. */
async function openScreen() {
  const app = await tab()
  await app.createPlan(starter({ cashCents: 10_000_000, yearlySpendingCents: 2_400_000 }))
  await app.openStorage()
  const { Assumptions } = await import('@/features/firelab/plan/Assumptions')
  const { usePlan } = await import('@/features/firelab/services/planning')
  const drafts = await import('@/shared/drafts')

  function Screen() {
    const state = usePlan()
    return state.status === 'ready' ? <Assumptions plan={state.plan} /> : null
  }

  render(<Screen />)
  await until(() => screen.queryByLabelText(RETURN) !== null)
  return { ...app, drafts }
}

type App = Awaited<ReturnType<typeof openScreen>>

const stored = async (app: App) => (await app.readPlan())!

/** Saves a change from another tab, as that tab's own screens would. */
async function fromAnotherTab(change: (plan: PlanDoc) => PlanDoc) {
  const other = await tab()
  const plan = (await other.readPlan())!
  expect((await other.savePlan(change(plan), plan.revision)).ok).toBe(true)
  await settle()
}

const assume = (key: 'investmentReturn' | 'inflation', value: number) => (plan: PlanDoc) => ({
  ...plan,
  assumptions: { ...plan.assumptions, [key]: { value, source: 'entered' as const } },
})

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const described = (label: string) =>
  (input(label).getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')

async function type(label: string, value: string) {
  await act(async () => input(label).focus())
  fireEvent.change(input(label), { target: { value } })
}
const enter = async (label: string) => {
  fireEvent.keyDown(input(label), { key: 'Enter' })
  await settle()
}
const leave = async (label: string) => {
  await act(async () => input(label).blur())
  await settle()
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await closeAndDeleteAll()
})

describe('saving as you go', () => {
  it('starts filled in and marked as default', async () => {
    await openScreen()

    expect(input(RETURN).value).toBe('6')
    expect(input(INFLATION).value).toBe('2.5')
    expect(input(SALARY).value).toBe('2.5')
    expect(input('Expense growth per year').value).toBe('2.5')
    expect(input('Investment fees per year').value).toBe('0')
    expect(input('Plan to age').value).toBe('95')
    expect(screen.getAllByText('Default')).toHaveLength(6)
    expect(described(RETURN)).toContain('A judgment, not a forecast or a statistic.')
    expect(screen.getByText('About 3.4% a year above inflation.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull()
  })

  it('saves a valid value 500 ms after the last key, and not before', async () => {
    const app = await openScreen()

    await type(RETURN, '4')
    await wait(300)
    await type(RETURN, '4.5')
    await wait(499)
    await settle()
    expect((await stored(app)).revision).toBe(1)

    await wait(1)

    await until(async () => (await stored(app)).revision === 2)
    expect((await stored(app)).assumptions.investmentReturn).toEqual({ value: 0.045, source: 'entered' })
  })

  it.each([
    ['on Enter', enter],
    ['on leaving the field', leave],
  ])('saves at once %s', async (_, finish) => {
    const app = await openScreen()

    await type(RETURN, '4')
    await finish(RETURN)

    await until(async () => (await stored(app)).revision === 2)
    expect((await stored(app)).assumptions.investmentReturn.value).toBe(0.04)
  })

  it('writes nothing for a field that was only visited', async () => {
    const app = await openScreen()

    await act(async () => input(RETURN).focus())
    await leave(RETURN)
    await wait(1000)
    await settle()

    expect((await stored(app)).revision).toBe(1)
    expect(app.drafts.hasDraftHere()).toBe(false)
  })

  it('says "Saved" only once the write has finished, and for 2 seconds', async () => {
    const app = await openScreen()
    // A write of another connection, kept going, so that this tab's write has to wait behind it.
    const database = await connect(indexedDB.open('futurelab'))
    const store = database.transaction('plans', 'readwrite').objectStore('plans')
    let held = true
    const keep = () => {
      if (held) store.count().onsuccess = keep
    }
    keep()

    await type(RETURN, '4')
    await enter(RETURN)
    expect(screen.queryByText('Saved')).toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(true)

    held = false

    await until(() => screen.queryByText('Saved') !== null)
    expect(screen.getByText('Saved').closest('[aria-live="polite"]')).not.toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(false)
    expect((await stored(app)).revision).toBe(2)
    await wait(1999)
    expect(screen.queryByText('Saved')).not.toBeNull()
    await wait(1)
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('leaves the typed text as typed while the field is still in use', async () => {
    const app = await openScreen()

    await type(RETURN, '6.')
    await wait(500)
    await until(async () => (await stored(app)).revision === 2)
    await settle()

    expect(input(RETURN).value).toBe('6.')
    await leave(RETURN)
    expect(input(RETURN).value).toBe('6')
  })

  it('keeps every decimal that is saved', async () => {
    const app = await openScreen()

    await type(RETURN, '6.1255')
    await leave(RETURN)
    await until(async () => (await stored(app)).revision === 2)
    await settle()

    expect((await stored(app)).assumptions.investmentReturn.value).toBe(0.061255)
    expect(input(RETURN).value).toBe('6.1255')
  })

  it.each([
    ['', 'Enter investment return.'],
    ['abc', 'Enter a percentage from -50 to 50.'],
    ['51', 'Enter a percentage from -50 to 50.'],
    ['-', 'Enter a percentage from -50 to 50.'],
  ])('keeps "%s", says why and saves nothing', async (typed, message) => {
    const app = await openScreen()

    await type(RETURN, typed)
    await wait(500)
    await settle()

    expect(input(RETURN).getAttribute('aria-invalid')).toBe('true')
    expect(described(RETURN)).toContain(message)
    expect(described(RETURN)).toContain('The projection still uses 6%.')
    expect(screen.getByText(message).closest('[aria-live="polite"]')).not.toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(true)
    expect((await stored(app)).revision).toBe(1)

    await leave(RETURN)
    expect(input(RETURN).value).toBe(typed)
    expect(described(RETURN)).toContain(message)
  })

  it('judges a half-typed value only after a pause, and takes it back once it is right', async () => {
    await openScreen()

    await type(RETURN, '-')
    await wait(499)
    expect(input(RETURN).getAttribute('aria-invalid')).toBe('false')
    await wait(1)
    expect(input(RETURN).getAttribute('aria-invalid')).toBe('true')

    await type(RETURN, '-1')
    expect(input(RETURN).getAttribute('aria-invalid')).toBe('false')
  })

  it('says that a failed write was not saved, keeps the text and tries again', async () => {
    const app = await openScreen()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('No room', 'QuotaExceededError')
    })

    await type(RETURN, '4')
    await leave(RETURN)
    await until(() => screen.queryByText(NOT_SAVED) !== null)

    expect(input(RETURN).value).toBe('4')
    expect(screen.queryByText('Saved')).toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(true)
    expect((await stored(app)).revision).toBe(1)

    vi.restoreAllMocks()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await until(() => screen.queryByText('Saved') !== null)
    expect(screen.queryByText(NOT_SAVED)).toBeNull()
    expect((await stored(app)).assumptions.investmentReturn.value).toBe(0.04)
  })

  it('marks a saved value as yours, and puts the default back', async () => {
    const app = await openScreen()
    await type(RETURN, '6')
    await enter(RETURN)
    await until(async () => (await stored(app)).revision === 1)
    await type(RETURN, '4')
    await leave(RETURN)
    await until(() => screen.queryByText('Your value') !== null)

    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))

    await until(async () => (await stored(app)).assumptions.investmentReturn.source === 'default')
    await settle()
    expect((await stored(app)).assumptions.investmentReturn.value).toBe(0.06)
    expect(input(RETURN).value).toBe('6')
    expect(screen.queryByText('Your value')).toBeNull()
  })

  it('counts a value typed over the default as yours, even when it is the same', async () => {
    const app = await openScreen()

    await type(RETURN, '6.0')
    await enter(RETURN)

    await until(async () => (await stored(app)).assumptions.investmentReturn.source === 'entered')
  })

  it('keeps an untouched growth with inflation, and a changed one where it was put', async () => {
    const app = await openScreen()

    await type(INFLATION, '4')
    await leave(INFLATION)
    await until(() => input(SALARY).value === '4')
    expect((await stored(app)).assumptions.salaryGrowth).toEqual({ value: { follow: 'inflation' }, source: 'default' })

    await type(SALARY, '1')
    await leave(SALARY)
    await until(async () => (await stored(app)).assumptions.salaryGrowth.source === 'entered')
    expect((await stored(app)).assumptions.salaryGrowth.value).toEqual({ follow: 'none', rate: 0.01 })

    await type(INFLATION, '3')
    await leave(INFLATION)
    await until(async () => (await stored(app)).assumptions.inflation.value === 0.03)
    await settle()
    expect(input(SALARY).value).toBe('1')
    expect(input('Expense growth per year').value).toBe('3')
  })
})

describe('with another tab', () => {
  it('follows a change of an untouched field', async () => {
    await openScreen()

    await fromAnotherTab(assume('investmentReturn', 0.07))

    await until(() => input(RETURN).value === '7')
    expect(screen.queryByText(ELSEWHERE)).toBeNull()
  })

  it('keeps the typed text of a field that was changed there, and keeps mine when asked', async () => {
    const app = await openScreen()
    await type(RETURN, '4')

    await fromAnotherTab(assume('investmentReturn', 0.07))
    await until(() => screen.queryByText(ELSEWHERE) !== null)
    await wait(500)
    await leave(RETURN)

    expect(input(RETURN).value).toBe('4')
    expect((await stored(app)).assumptions.investmentReturn.value).toBe(0.07)
    expect(app.drafts.hasDraftHere()).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }))

    await until(async () => (await stored(app)).assumptions.investmentReturn.value === 0.04)
    await until(() => screen.queryByText(ELSEWHERE) === null)
  })

  it('takes theirs when asked', async () => {
    const app = await openScreen()
    await type(RETURN, '4')
    await fromAnotherTab(assume('investmentReturn', 0.07))
    await until(() => screen.queryByText(ELSEWHERE) !== null)

    fireEvent.click(screen.getByRole('button', { name: 'Use theirs' }))
    await wait(1000)
    await settle()

    expect(input(RETURN).value).toBe('7')
    expect(screen.queryByText(ELSEWHERE)).toBeNull()
    expect(app.drafts.hasDraftHere()).toBe(false)
    expect((await stored(app)).revision).toBe(2)
  })

  it('saves beside a change of a different value, and keeps both', async () => {
    const app = await openScreen()
    await type(RETURN, '4')

    await fromAnotherTab(assume('inflation', 0.04))
    await enter(RETURN)

    await until(async () => (await stored(app)).revision === 3)
    const { assumptions } = await stored(app)
    expect([assumptions.investmentReturn.value, assumptions.inflation.value]).toEqual([0.04, 0.04])
    expect(screen.queryByText(ELSEWHERE)).toBeNull()
  })

  it('never reports this tab’s own saves as another tab’s', async () => {
    const app = await openScreen()
    await fromAnotherTab(assume('inflation', 0.04))

    for (const [value, revision] of [
      ['4', 3],
      ['4.5', 4],
      ['5', 5],
    ] as const) {
      await type(RETURN, value)
      await wait(500)
      await until(async () => (await stored(app)).revision === revision)
      expect(screen.queryByText(ELSEWHERE)).toBeNull()
    }
  })
})

describe('in read-only mode', () => {
  it('cannot be edited, and keeps text that was not saved', async () => {
    await openScreen()
    await type(RETURN, '4')

    await act(async () => void (await connect(indexedDB.open('futurelab', NEWER_DATABASE))))
    await until(() => input(RETURN).readOnly)
    await wait(500)
    await leave(RETURN)

    expect(input(RETURN).value).toBe('4')
    expect(screen.getByText('Not saved.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reset|Try again/ })).toBeNull()
    const plan = await done(
      (await connect(indexedDB.open('futurelab'))).transaction('plans').objectStore('plans').getAll(),
    )
    expect(plan[0]!.revision).toBe(1)
  })
})
