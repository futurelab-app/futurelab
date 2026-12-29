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

/**
 * Keeps whatever is focused clear of a block that stays over one edge of the window.
 * The stylesheet turns the block's height, set here, into scroll margins. Returns a function that undoes it all.
 */
export function coverEdge(edge: 'top' | 'bottom', block: HTMLElement): () => void {
  const root = document.documentElement
  const observer = new ResizeObserver(() => {
    root.style.setProperty(`--covered-${edge}`, `${block.offsetHeight}px`)
    if (edge !== 'bottom') return
    // The end of the page must be able to scroll clear of a block at the bottom.
    document.body.style.paddingBottom = block.offsetHeight ? `${block.offsetHeight + GAP}px` : ''
    uncover(block)
  })
  observer.observe(block)
  block.dataset.covers = edge
  document.addEventListener('focusin', reveal)

  return () => {
    observer.disconnect()
    delete block.dataset.covers
    if (!document.querySelector('[data-covers]')) document.removeEventListener('focusin', reveal)
    root.style.removeProperty(`--covered-${edge}`)
    if (edge === 'bottom') document.body.style.paddingBottom = ''
  }
}
