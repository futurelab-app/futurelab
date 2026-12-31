// Whether the person has answered the explanation of where their data lives, or read it above the first questions.
const KEY = 'futurelab.dataExplained'

const listeners = new Set<() => void>()
// Set when storage would not keep the answer, which then lasts until the page closes.
let unkept = false

export function subscribeDataExplained(notify: () => void): () => void {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

export function isDataExplained(): boolean {
  if (unkept) return true
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    // An answer that cannot be read would be asked for on every visit.
    return true
  }
}

export function markDataExplained(): void {
  try {
    localStorage.setItem(KEY, 'yes')
  } catch {
    unkept = true
  }
  listeners.forEach((notify) => notify())
}

/** For when everything stored has just been deleted, the answer with it. */
export function resetDataExplained(): void {
  unkept = false
  listeners.forEach((notify) => notify())
}
