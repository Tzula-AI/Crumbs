import type { Library } from './library'

export class NotShared extends Error {
  constructor() {
    super('This item is private or still being saved, so nothing was sent.')
  }
}

export class Privacy {
  private readonly uses = new Set<{ ids: readonly string[]; stopped: AbortController }>()

  private readonly holds = new Map<string, NodeJS.Timeout>()

  constructor(
    private readonly library: Library,
    private readonly holdLimitMs: number,
    private readonly released: () => void
  ) {}

  hold(id: string): void {
    clearTimeout(this.holds.get(id))
    const limit = setTimeout(() => this.release(id), this.holdLimitMs)
    limit.unref()
    this.holds.set(id, limit)
    this.library.hold(id)
    this.stopWhatIsNoLongerShared()
  }

  release(id: string): void {
    if (!this.holds.has(id)) return
    clearTimeout(this.holds.get(id))
    this.holds.delete(id)
    this.library.release(id)
    this.released()
  }

  close(): void {
    for (const limit of this.holds.values()) clearTimeout(limit)
    this.holds.clear()
  }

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
