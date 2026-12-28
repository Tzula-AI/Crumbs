const SETTLED_MS = 250

interface VisibleEntry extends IntersectionObserverEntry {
  isVisible: boolean
}

export class ClearSight {
  private clearSince = Infinity
  private readonly observer: IntersectionObserver

  constructor(private readonly element: Element) {
    this.observer = new IntersectionObserver((entries) => {
      const { isVisible } = entries.at(-1) as VisibleEntry
      if (!isVisible) this.clearSince = Infinity
      else if (this.clearSince === Infinity) this.clearSince = performance.now()
    }, { threshold: [0.99, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit)
  }

  start(): void {
    this.clearSince = Infinity
    this.observer.disconnect()
    this.observer.observe(this.element)
  }

  stop(): void {
    this.observer.disconnect()
    this.clearSince = Infinity
  }

  get isSettled(): boolean {
    return performance.now() - this.clearSince >= SETTLED_MS
  }
}
