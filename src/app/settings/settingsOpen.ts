import { create } from 'zustand'

/** A part of Settings that it can be opened at. */
export type SettingsSection = 'versions'

type SettingsState = {
  open: boolean
  section: SettingsSection | null
  /** Whether it was opened from the starter form, which the person then chose over what is typed there. */
  fromStarter: boolean
  /** Set when whatever closed it places focus itself. */
  quiet: boolean
  /** What runs once it has left the screen, so that only one dialog is open at a time. */
  then: (() => void) | null
}

export const useSettings = create<SettingsState>()(() => ({
  open: false,
  section: null,
  fromStarter: false,
  quiet: false,
  then: null,
}))

export function openSettings(section: SettingsSection | null = null, fromStarter = false): void {
  useSettings.setState({ open: true, section, fromStarter, quiet: false, then: null })
}

/** Runs `then` once Settings is closed, which is at once when it is not open. */
export function closeSettings(then?: () => void): void {
  if (!useSettings.getState().open) return then?.()
  useSettings.setState({ open: false, quiet: !!then, then: then ?? null })
}

export function settingsClosed(): void {
  const { then } = useSettings.getState()
  useSettings.setState({ then: null })
  then?.()
}

export const isSettingsOpen = (): boolean => useSettings.getState().open
