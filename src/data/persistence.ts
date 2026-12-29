/**
 * Whether the browser agreed not to clear the stored data by itself. This only looks: saving the first plan is what
 * asks for it.
 */
export async function readPersistence(): Promise<'kept' | 'notPromised'> {
  try {
    return (await navigator.storage.persisted()) ? 'kept' : 'notPromised'
  } catch {
    // A browser that cannot say has promised nothing.
    return 'notPromised'
  }
}
