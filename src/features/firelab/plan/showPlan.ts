import { createContext } from 'react'

/** Brings the plan side on screen, where a narrow screen may be showing the results. It is done when it returns. */
export const ShowPlan = createContext<() => void>(() => {})

/** Shows the results side and opens the question about leftover money there, with focus. */
export const OpenLeftOver = createContext<() => void>(() => {})
