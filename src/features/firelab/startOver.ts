import { create } from 'zustand'
import { planGeneration, usePlanGeneration } from './services/planEditor'

// The replacement count when they were opened, so that any replacement of the plan closes them.
const useOpened = create<{ at: number | null }>()(() => ({ at: null }))

/** Opens the first questions over the plan, which stays as it is until they are finished. */
export const startOver = (): void => useOpened.setState({ at: planGeneration() })

export const stopStartingOver = (): void => useOpened.setState({ at: null })

export function useStartingOver(): boolean {
  const generation = usePlanGeneration()
  return useOpened((state) => state.at) === generation
}
