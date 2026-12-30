// Room for the outline around a focused field.
const GAP = 8

// Safari does not allow for a covered edge when focus moves. Only visible focus, so a clicked button never moves away.
function reveal({ target }: FocusEvent) {
  requestAnimationFrame(() => {
    const element = target as Element
    if (!element.closest('[data-covers]') && element.matches(':focus-visible')) {
      element.scrollIntoView({ block: 'nearest' })
    }
  })
}

// What already has focus can end up under a block at the bottom that appears or grows.
function uncover(block: HTMLElement) {
  const element = document.activeElement
  // A dialog lies over the block.
  if (!element?.matches(':focus-visible') || element.closest('[data-covers], [role="dialog"], [role="alertdialog"]'))
    return
  const { top, bottom } = element.getBoundingClientRect()
  if (top < window.innerHeight && bottom > window.innerHeight - block.offsetHeight) {
    element.scrollIntoView({ block: 'nearest' })
  }
}

// A block that arrives or grows while a button is held would take the release, and the click would be lost. So a press
// that began elsewhere goes through the block until it is over, and nothing is moved meanwhile.
function watchPresses(block: HTMLElement, over: () => void): () => void {
  let timer: number | undefined

  const release = () => {
    window.clearTimeout(timer)
    if (!('passThrough' in block.dataset)) return
    delete block.dataset.passThrough
    over()
  }
  // A finger's click follows its release by a moment, and a drag or a scroll has no click at all.
  const wait = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(release, 400)
  }

  const listeners = {
    pointerdown: (event: Event) => {
      if ((event as PointerEvent).button !== 0 || block.contains(event.target as Node)) return
      window.clearTimeout(timer)
      block.dataset.passThrough = ''
    },
    pointerup: wait,
    pointercancel: wait,
    click: release,
  }
  // Ahead of the page, which may stop an event on its way up.
  for (const [type, listener] of Object.entries(listeners)) document.addEventListener(type, listener, true)

  return () => {
    window.clearTimeout(timer)
    delete block.dataset.passThrough
    for (const [type, listener] of Object.entries(listeners)) document.removeEventListener(type, listener, true)
  }
}

/**
 * Keeps whatever is focused clear of a block that stays over one edge of the window.
 * The stylesheet turns the block's height, set here, into scroll margins. Returns a function that undoes it all.
 */
export function coverEdge(edge: 'top' | 'bottom', block: HTMLElement): () => void {
  const root = document.documentElement
  const fit = () => {
    if ('passThrough' in block.dataset) return
    root.style.setProperty(`--covered-${edge}`, `${block.offsetHeight}px`)
    if (edge !== 'bottom') return
    // The end of the page must be able to scroll clear of a block at the bottom.
    document.body.style.paddingBottom = block.offsetHeight ? `${block.offsetHeight + GAP}px` : ''
    uncover(block)
  }
  const observer = new ResizeObserver(fit)
  observer.observe(block)
  const unwatch = edge === 'bottom' ? watchPresses(block, fit) : undefined
  block.dataset.covers = edge
  document.addEventListener('focusin', reveal)

  return () => {
    observer.disconnect()
    unwatch?.()
    delete block.dataset.covers
    if (!document.querySelector('[data-covers]')) document.removeEventListener('focusin', reveal)
    root.style.removeProperty(`--covered-${edge}`)
    if (edge === 'bottom') document.body.style.paddingBottom = ''
  }
}
