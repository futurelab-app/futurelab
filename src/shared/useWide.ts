import { useCallback, useSyncExternalStore } from 'react'

function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', notify)
      return () => media.removeEventListener('change', notify)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

/** Whether the window is wide enough for two columns. */
export const useWide = () => useMedia('(min-width: 64rem)')

/** Whether the window is high enough for anything to stay on screen while the page scrolls. */
export const useTall = () => useMedia('(min-height: 480px)')
