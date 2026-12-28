import type { Library } from './library'

export class NotShared extends Error {
  constructor() {
    super('This item is private, so nothing was sent.')
  }
}

export class Privacy {
  private readonly uses = new Set<{ ids: readonly string[]; stopped: AbortController }>()

  constructor(private readonly library: Library) {}

  async whileShared<T>(ids: readonly string[], send: (stopped: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.library.mayAllLeave(ids)) throw new NotShared()
    const use = { ids, stopped: new AbortController() }
    this.uses.add(use)
    try {
      return await send(use.stopped.signal)
    } catch (error) {
      throw use.stopped.signal.aborted ? new NotShared() : error
    } finally {
      this.uses.delete(use)
    }
  }

  stopWhatIsNoLongerShared(): void {
    for (const { ids, stopped } of this.uses) if (!this.library.mayAllLeave(ids)) stopped.abort()
  }
}
