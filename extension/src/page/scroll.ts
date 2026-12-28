import type { Point, Rect } from '@shared/capture'
import { eachElement } from './describe'
import { deepestAt, parentOf, styleOf } from './parts'

export interface StitchPlan {
  view: Rect
  height: number
  windowWidth: number
}

const WORTH_IT = 1.2
const MOST_VIEWS = 15
const TALLEST = 20_000
const PICTURES_DEADLINE_MS = 900
const SMALLEST_SHARE = 0.5

export function scrollerAt(point: Point, isOwn: (element: Element) => boolean): Element | null {
  const scroller = document.scrollingElement ?? document.documentElement
  if (scroller.scrollHeight > innerHeight * WORTH_IT && styleOf(scroller).overflowY !== 'hidden') return scroller
  for (let spot = deepestAt(document, point, isOwn); spot; spot = parentOf(spot)) {
    const { element } = spot
    if (element.ownerDocument !== document || !/^(auto|scroll|overlay)$/.test(styleOf(element).overflowY)) continue
    const isLarge = element.clientWidth * element.clientHeight >= innerWidth * innerHeight * SMALLEST_SHARE
    if (isLarge && element.scrollHeight > element.clientHeight * WORTH_IT) return element
  }
  return null
}

const settle = () => Promise.race([
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  new Promise((done) => setTimeout(done, 250))
])

export class ScrollingPicture {
  private readonly changed = new Map<HTMLElement, string | null>()
  private readonly startedAt: Point
  private readonly isWholePage: boolean

  constructor(private readonly scroller: Element) {
    this.startedAt = { x: scroller.scrollLeft, y: scroller.scrollTop }
    this.isWholePage = scroller === document.scrollingElement || scroller === document.documentElement
  }

  begin(): StitchPlan {
    this.set(this.scroller as HTMLElement, { 'scroll-behavior': 'auto', 'scroll-snap-type': 'none' })
    const view = this.view()
    return { view, windowWidth: innerWidth, height: Math.min(this.scroller.scrollHeight, view.height * MOST_VIEWS, TALLEST) }
  }

  async step(top: number): Promise<{ top: number }> {
    this.scroller.scrollTo({ left: 0, top, behavior: 'instant' })
    await settle()
    this.calmPinned(top === 0)
    await this.picturesInView()
    await settle()
    return { top: this.scroller.scrollTop }
  }

  end(): void {
    for (const [element, style] of this.changed) {
      if (style === null) element.removeAttribute('style')
      else element.setAttribute('style', style)
    }
    this.changed.clear()
    this.scroller.scrollTo({ left: this.startedAt.x, top: this.startedAt.y, behavior: 'instant' })
  }

  private view(): Rect {
    if (this.isWholePage) return { x: 0, y: 0, width: document.documentElement.clientWidth, height: innerHeight }
    const { left, top } = this.scroller.getBoundingClientRect()
    return { x: left + this.scroller.clientLeft, y: top + this.scroller.clientTop, width: this.scroller.clientWidth, height: this.scroller.clientHeight }
  }

  private calmPinned(isFirst: boolean): void {
    const { height } = this.view()
    const calm = (element: Element) => {
      if (element === this.scroller || !(element instanceof HTMLElement)) return
      const { position, zIndex } = styleOf(element)
      if (position === 'sticky') return this.set(element, { position: 'relative', top: 'auto', bottom: 'auto', left: 'auto', right: 'auto' })
      if (position !== 'fixed') return
      const rect = element.getBoundingClientRect()
      const isBackdrop = Number(zIndex) < 0 && rect.height >= height * 0.9
      const isTopBar = rect.top < height / 2 && rect.height < height / 2
      if (!isBackdrop && !(isFirst && isTopBar)) this.set(element, { visibility: 'hidden', transition: 'none' })
    }
    for (const element of document.body.querySelectorAll('*')) {
      calm(element)
      if (element.shadowRoot) for (const child of element.shadowRoot.children) eachElement(child, calm)
    }
  }

  private set(element: HTMLElement, styles: Record<string, string>): void {
    if (!this.changed.has(element)) this.changed.set(element, element.getAttribute('style'))
    for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, 'important')
  }

  private async picturesInView(): Promise<void> {
    const waiting = [...document.images].filter((image) => {
      const { top, bottom, width } = image.getBoundingClientRect()
      return width > 0 && bottom > 0 && top < innerHeight && !image.complete
    })
    if (!waiting.length) return
    await Promise.race([Promise.allSettled(waiting.map((image) => image.decode())), new Promise((done) => setTimeout(done, PICTURES_DEADLINE_MS))])
  }
}
