export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled' | 'failed'

function download(file: File): void {
  const address = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = address
  link.download = file.name
  link.click()
  // The browser may still be reading it for a while after the click.
  setTimeout(() => URL.revokeObjectURL(address), 60_000)
}

/**
 * Hands a file to the share sheet on a touch device that can share it, and downloads it otherwise. It has to be called
 * straight from a press, because the share sheet refuses to open once anything has been waited for.
 */
export async function saveFile(file: File): Promise<SaveOutcome> {
  try {
    const data = { files: [file] }
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.(data)) {
      await navigator.share(data)
      return 'shared'
    }
    download(file)
    return 'downloaded'
  } catch (error) {
    // Closing the share sheet.
    return (error as Error).name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
