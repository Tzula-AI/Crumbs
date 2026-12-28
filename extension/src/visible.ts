const SETTLED_MS = 250
export const LOOK_EVERY_MS = 100

interface VisibleEntry extends IntersectionObserverEntry {
  isVisible: boolean
}

export const browserSeesCovers = 'trackVisibility' in IntersectionObserver.prototype

export class ClearSight {
  private clearSince = Infinity
  private looking: ReturnType<typeof setInterval> | undefined
  private readonly observer = browserSeesCovers
    ? new IntersectionObserver((entries) => this.saw((entries.at(-1) as VisibleEntry).isVisible), { threshold: [0.99, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit)
    : null

  constructor(private readonly element: Element, private readonly look?: () => boolean) {}

  start(): void {
    this.stop()
    this.observer?.observe(this.element)
    if (!this.observer && this.look) this.looking = setInterval(() => this.saw(this.look!()), LOOK_EVERY_MS)
  }

  stop(): void {
    this.observer?.disconnect()
    clearInterval(this.looking)
    this.clearSince = Infinity
  }

  saw(isClear: boolean): void {
    if (!isClear) this.clearSince = Infinity
    else if (this.clearSince === Infinity) this.clearSince = performance.now()
  }

  get isSettled(): boolean {
    return performance.now() - this.clearSince >= SETTLED_MS
  }
}
