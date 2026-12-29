type Held = { name: string; mode: string; clientId: string }

/** Web Locks as several tabs see them: one list of held locks, each tagged with its tab. Nothing is exclusive. */
export function fakeLocks() {
  const held: Held[] = []
  const tab = (clientId: string) => ({
    async request(
      name: string,
      optionsOrRun: { mode?: string } | (() => unknown),
      run?: () => unknown,
    ): Promise<unknown> {
      const callback = typeof optionsOrRun === 'function' ? optionsOrRun : run!
      await Promise.resolve()
      const lock = { name, clientId, mode: typeof optionsOrRun === 'function' ? 'exclusive' : optionsOrRun.mode! }
      held.push(lock)
      try {
        return await callback()
      } finally {
        held.splice(held.indexOf(lock), 1)
      }
    },
    query: async () => ({ held: held.map((lock) => ({ ...lock })), pending: [] }),
  })
  /** Holds the draft lock as a tab with an unsaved entry does, until the returned function is called. */
  const draftIn = (clientId: string) => {
    let release = () => {}
    const done = new Promise<void>((resolve) => (release = resolve))
    void tab(clientId).request('futurelab-draft', { mode: 'shared' }, () => done)
    return release
  }
  return { held, tab, draftIn }
}
