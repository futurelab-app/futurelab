import { useEffect, useRef, type RefObject } from 'react'

/** Closes the form and then calls `then`. A form with typed changes asks first, and may not close. */
type MakeWay = (then: () => void) => void

// One item form is open at a time, across every list.
let open: RefObject<MakeWay> | null = null

export function useOpenForm(makeWay: MakeWay): void {
  const latest = useRef(makeWay)

  useEffect(() => {
    latest.current = makeWay
  })

  useEffect(() => {
    open = latest
    return () => {
      if (open === latest) open = null
    }
  }, [])
}

/** Runs `then`, which opens a form, once no other form is in the way. */
export function afterOpenForm(then: () => void): void {
  if (open) open.current(then)
  else then()
}
