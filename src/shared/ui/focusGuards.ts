// Base UI makes the focus guards of a dialog buttons for VoiceOver and gives them no name. They take the dialog's title.
export function nameFocusGuards(popup: HTMLElement | null) {
  const title = popup?.querySelector('[data-slot$="-title"]')?.textContent
  if (!title) return
  for (const guard of popup!.parentElement!.querySelectorAll(':scope > [data-base-ui-focus-guard]')) {
    guard.setAttribute('aria-label', title)
  }
}
