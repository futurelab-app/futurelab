import { createContext } from 'react'

/** Brings the plan side on screen, where a narrow screen may be showing the results. It is done when it returns. */
export const ShowPlan = createContext<() => void>(() => {})
