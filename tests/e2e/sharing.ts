import type { Page } from '@playwright/test'

declare global {
  interface Window {
    shared?: { name: string; type: string; text: string; duringPress: boolean }
    shareResult?: 'done' | 'cancel' | 'fail' | 'hold'
    finishShare?: () => void
  }
}

/** A device that shares no files, so that a touch screen downloads too. */
export const noShareSheet = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => false })
  })

/** Stands in for a touch device and its share sheet, which a test cannot show. */
export const shareSheet = (page: Page) =>
  page.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = (query) => {
      const result = match(query)
      return query === '(pointer: coarse)' ? Object.defineProperty(result, 'matches', { value: true }) : result
    }
    window.shareResult = 'done'
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      async value({ files }: { files: File[] }) {
        // The browser opens the sheet only for a call made while the press is being handled.
        const duringPress = window.event?.type === 'click'
        const [file] = files
        window.shared = { name: file!.name, type: file!.type, text: await file!.text(), duringPress }
        const result = window.shareResult
        if (result === 'cancel') throw new DOMException('Closed.', 'AbortError')
        if (result === 'fail') throw new DOMException('Refused.', 'NotAllowedError')
        if (result === 'hold') await new Promise<void>((resolve) => (window.finishShare = resolve))
      },
    })
  })
