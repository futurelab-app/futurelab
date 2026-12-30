import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectionTable } from '@/features/firelab/results/ProjectionTable'
import { ResultsPanel, ResultsSkeleton } from '@/features/firelab/results/ResultsPanel'
import { Verdict } from '@/features/firelab/results/Verdict'
import { verdictView } from '@/features/firelab/services/resultsView'
import { hasDraftHere } from '@/shared/drafts'
import { project, starter } from './plans'

// Nothing is stored in these tests, which otherwise makes the app read-only.
const storage = vi.hoisted(() => ({ readOnly: true }))
vi.mock('@/features/firelab/services/planEditor', async (original) => ({
  ...(await original<typeof import('@/features/firelab/services/planEditor')>()),
  useReadOnly: () => storage.readOnly,
}))

afterEach(() => {
  storage.readOnly = true
  cleanup()
  vi.unstubAllGlobals()
})

describe('results that could not be calculated', () => {
  it('say that the saved plan is unchanged, offer a reload and show no verdict', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))

    render(<ResultsPanel plan={starter({})} outcome={{ ok: false, reason: 'failed' }} ref={null} />)

    expect(screen.getByRole('alert').textContent).toBe(
      "The projection couldn't be calculated. Your saved plan is unchanged.",
    )
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(screen.queryByText(/Before tax/)).toBeNull()
  })
})

describe('what stands under the verdict', () => {
  const WORSE = 'Taxes will make this look worse.'
  const show = (input: ReturnType<typeof starter>) =>
    render(<Verdict view={verdictView(input, project(input), 'today')} mode="today" />)

  it.each([
    ['lasts', starter({ cashCents: 10_000_000, yearlySpendingCents: 100_000 })],
    ['runs short', starter({ cashCents: 2_400_000, yearlySpendingCents: 1_200_000 })],
  ])('is that the figure is before tax and taxes will make it worse, when the money %s', (_, input) => {
    show(input)

    expect(screen.getByText("Before tax · Today's dollars")).toBeVisible()
    expect(screen.getByText(WORSE)).toBeVisible()
  })

  it('is nothing when nothing is entered', () => {
    show(starter({}))

    expect(screen.getByText('Nothing to project yet.')).toBeVisible()
    expect(screen.queryByText(WORSE)).toBeNull()
    expect(screen.queryByText(/Before tax/)).toBeNull()
  })
})

describe('the question about leftover money', () => {
  const show = () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const plan = starter({ birthMonth: '1992-01', cashCents: 100_000, yearlyIncomeCents: 1_200_000 })
    render(<ResultsPanel plan={plan} outcome={{ ok: true, projection: project(plan) }} ref={null} />)
  }
  const line = /is left over in 2027\. It stays in cash until you choose\. Before tax\.$/

  it('is only its line while nothing can be changed', () => {
    show()

    expect(screen.getByText(line)).toBeVisible()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save choice' })).toBeNull()
  })

  it('has neither choice picked, and a picked one is an unsaved entry', () => {
    storage.readOnly = false
    show()

    const choices = screen.getAllByRole('radio')
    expect(choices.map((choice) => choice.getAttribute('aria-checked'))).toEqual(['false', 'false'])
    expect(hasDraftHere()).toBe(false)

    fireEvent.click(choices[0]!)
    expect(hasDraftHere()).toBe(true)
  })
})

describe('a table of a plan with savings', () => {
  it('has a column for what you saved and one for what your employer added', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const plan = starter({ cashCents: 100_000 })
    const projection = project(plan)
    Object.assign(projection.months[0]!, { savedCents: 120_000, matchCents: 40_000 })

    render(<ProjectionTable plan={plan} projection={projection} mode="future" />)

    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers.slice(3, 7)).toEqual(['Spending', 'You saved', 'Employer adds', 'Left over'])
    const cells = within(screen.getAllByRole('row')[1]!).getAllByRole('cell')
    expect([cells[3]!.textContent, cells[4]!.textContent]).toEqual(['$1,200', '$400'])
    expect(screen.getByText('Employer money is not part of Left over.')).toBeVisible()
  })
})

describe('results that are still loading', () => {
  it('have the switch off, and the header of the table over six placeholder rows', () => {
    render(<ResultsSkeleton />)

    for (const name of ["Today's dollars", 'Future dollars']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Year',
      'Net worth',
      'Income',
      'Spending',
      'Left over',
      'Growth after fees',
      'Cash',
      'Investments',
    ])
    expect(screen.getAllByRole('row')).toHaveLength(7)
  })
})
