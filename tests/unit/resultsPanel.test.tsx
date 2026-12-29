import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResultsPanel, ResultsSkeleton } from '@/features/firelab/results/ResultsPanel'
import { starter } from './plans'

afterEach(() => {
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

describe('results that are still loading', () => {
  it('have the switch off, and the header of the table over six placeholder rows', () => {
    render(<ResultsSkeleton />)

    for (const name of ["Today's dollars", 'Future dollars']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getByRole('columnheader', { name: 'Net worth' })).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(7)
  })
})
