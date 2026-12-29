import type { Point } from '@shared/capture'
import { askBackground } from '../messages'
import { icon, make } from '../make'
import type { PanelNews, Thumb } from '../panel-messages'
import { browserSeesCovers, ClearSight, LOOK_EVERY_MS } from '../visible'
import { CoverCheck } from './cover'
import look from './mark.css?inline'

export interface MarkActions {
  howToSave(element: Element): Promise<'file' | 'record' | 'protected'>
  save(element: Element, thumb: Thumb): Promise<string>
}

const SMALLEST = { width: 96, height: 72 }
const SMALLEST_SOUND = { width: 120, height: 24 }
const TICK_MS = 1600
const LEAVE_MS = 250
const EDGE = 8
const MARK = 30
const PANEL_WIDTH = 292
const LARGEST_PANEL = 420
const STILL_MS = 250
const PINNED = { all: 'initial', position: 'fixed', inset: '0 auto auto 0', width: '0', height: '0', overflow: 'visible', border: '0', padding: '0', margin: '0', background: 'none', 'z-index': '2147483647' }

function savableUnder(root: Document | ShadowRoot, point: Point): Element | null {
  for (const element of root.elementsFromPoint(point.x, point.y)) {
    if (element.getRootNode() !== root) continue
    const inside = element.shadowRoot && savableUnder(element.shadowRoot, point)
    if (inside) return inside
    const isSound = element.localName === 'audio'
    if (!isSound && element.localName !== 'video' && element.localName !== 'img') continue
    const { width, height } = element.getBoundingClientRect()
    const least = isSound ? SMALLEST_SOUND : SMALLEST
    if (width >= least.width && height >= least.height) return element
  }
  return null
}

function dress(root: ShadowRoot): void {
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(look)
    root.adoptedStyleSheets = [sheet]
  } catch {
    const style = make('style')
    style.textContent = look
    root.append(style)
  }
}

export class Mark {
  readonly host = make('div', { popover: 'manual' })
  private readonly button = make('button', { type: 'button', class: 'mark', 'aria-label': 'Save to Crumbs', title: 'Save to Crumbs' }, icon('crumbs', 17))
  private readonly root = this.host.attachShadow({ mode: 'closed' })
  private readonly saved = new WeakMap<Element, string>()
  private target: Element | null = null
  private readonly removed = new Set<string>()
  private readonly cover = new CoverCheck(this.host)
  private readonly sight = new ClearSight(this.button, () => this.cover.isInPlainSight(this.button))
  private watchingPanel: ReturnType<typeof setInterval> | undefined
  private panel: { element: HTMLElement; token: string; target: Element } | null = null
  private placed = { left: 0, top: 0, since: 0 }
  private isBusy = false
  private leaving: ReturnType<typeof setTimeout> | undefined
  private nextLook = 0

  constructor(private readonly actions: MarkActions) {
    dress(this.root)
    this.root.append(this.button)
    this.button.hidden = true
    for (const [name, value] of Object.entries(PINNED)) this.host.style.setProperty(name, value, 'important')
    this.button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.isTrusted) void this.press()
    })
    for (const name of ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'mouseup', 'click', 'input', 'wheel']) this.host.addEventListener(name, (event) => event.stopPropagation())
  }

  watch(): void {
    if (!browserSeesCovers && window !== top) return
    let point: Point = { x: -1, y: -1 }
    addEventListener('pointermove', (event) => {
      if (!event.isTrusted || event.pointerType === 'touch') return
      point = { x: event.clientX, y: event.clientY }
      this.nextLook ||= requestAnimationFrame(() => {
        this.nextLook = 0
        this.lookAt(point)
      })
    }, { capture: true, passive: true })
    document.documentElement.addEventListener('pointerleave', () => this.lookAt({ x: -1, y: -1 }))
    const follow = () => {
      if (this.target?.isConnected) this.place()
      else if (this.target) this.hide()
    }
    addEventListener('scroll', follow, { capture: true, passive: true })
    addEventListener('resize', follow)
    addEventListener('pagehide', () => this.closePanel())
    addEventListener('pointerdown', (event) => { if (event.isTrusted && !event.composedPath().includes(this.host)) this.closePanel() }, true)
  }

  hide(): void {
    this.target = null
    this.button.hidden = true
    this.sight.stop()
    if (!this.panel) this.host.remove()
  }

  setConcealed(isConcealed: boolean): void {
    if (isConcealed) this.host.style.setProperty('display', 'none', 'important')
    else this.host.style.removeProperty('display')
  }

  private lookAt(point: Point): void {
    if (this.panel || this.isBusy) return
    const isOnMark = !this.button.hidden && contains(this.button.getBoundingClientRect(), point)
    const found = isOnMark ? this.target : savableUnder(document, point)
    if (found) {
      clearTimeout(this.leaving)
      this.leaving = undefined
      if (found !== this.target) this.show(found)
    } else if (this.target) this.leaving ??= setTimeout(() => {
      this.leaving = undefined
      if (!this.panel && !this.isBusy) this.hide()
    }, LEAVE_MS)
  }

  private show(element: Element): void {
    this.target = element
    if (!this.host.isConnected) document.documentElement.append(this.host)
    if (!this.host.matches(':popover-open')) {
      this.cover.rememberWhatIsBelow()
      this.host.showPopover()
    }
    this.sight.start()
    this.setTick(this.saved.has(element))
    this.button.hidden = false
    this.place()
  }

  private place(): void {
    const { left, right, top, bottom, height } = this.target!.getBoundingClientRect()
    if (bottom < 0 || top > innerHeight) {
      this.button.hidden = true
      return
    }
    this.button.hidden = false
    const isLow = height < 80
    const x = Math.min(innerWidth - 30 - EDGE, Math.max(left, right - (isLow ? 26 : 40)))
    const y = Math.max(EDGE, top + (isLow ? -10 : 10))
    this.button.style.translate = `${x}px ${y}px`
    if (x !== this.placed.left || y !== this.placed.top) this.placed = { left: x, top: y, since: performance.now() }
    if (!this.panel) return
    const { element } = this.panel
    const panelHeight = element.offsetHeight
    const panelLeft = Math.max(EDGE, Math.min(innerWidth - PANEL_WIDTH - EDGE, x + MARK - PANEL_WIDTH))
    const below = y + MARK + EDGE
    element.style.translate = `${panelLeft}px ${below + panelHeight > innerHeight - EDGE ? Math.max(EDGE, y - panelHeight - EDGE) : below}px`
  }

  private setTick(isSaved: boolean): void {
    this.button.toggleAttribute('data-saved', isSaved)
    const label = isSaved ? 'Saved. Open in Crumbs' : 'Save to Crumbs'
    this.button.setAttribute('aria-label', label)
    this.button.title = label
    this.button.replaceChildren(icon(isSaved ? 'tick' : 'crumbs', isSaved ? 18 : 17))
  }

  private async press(): Promise<void> {
    const { target } = this
    if (!target || this.isBusy || this.panel || !this.sight.isSettled || !this.isWherePlaced()) return
    const known = this.saved.get(target)
    if (known) return void askBackground('open-saved', { token: known }).catch(() => this.forget(target))
    this.isBusy = true
    try {
      const how = await this.actions.howToSave(target)
      const token = await this.actions.save(target, thumbOf(target))
      const ending = askBackground<boolean>('save-ended', { token })
      if (how === 'file') this.openPanel(target, token)
      const isSaved = await ending
      if (isSaved && !this.removed.delete(token)) {
        this.saved.set(target, token)
        if (this.target === target) this.setTick(true)
      }
      if (how !== 'file' || (!isSaved && !this.panel)) this.openPanel(target, token)
    } catch {
      this.hide()
    } finally {
      this.isBusy = false
    }
  }

  private forget(target: Element): void {
    this.saved.delete(target)
    if (this.target === target) this.setTick(false)
  }

  private openPanel(target: Element, token: string): void {
    this.closePanel()
    if (this.target !== target) this.show(target)
    const frame = make('iframe', { title: 'Crumbs', credentialless: '', src: chrome.runtime.getURL('panel.html') })
    const element = make('div', { class: 'panel' }, frame)
    frame.addEventListener('load', () => frame.contentWindow?.postMessage({ crumbsPanel: token }, '*'), { once: true })
    this.panel = { element, token, target }
    this.root.append(element)
    this.place()
    if (!browserSeesCovers) this.watchPanel(element, token)
    frame.focus({ preventScroll: true })
  }

  followPanel({ token, news, height = 0 }: PanelNews): void {
    if (news === 'removed') {
      this.removed.add(token)
      for (const target of [this.panel?.target, this.target]) if (target && this.saved.get(target) === token) this.forget(target)
    }
    if (this.panel?.token !== token) return
    if (news === 'closed') this.closePanel()
    if (news === 'height') {
      this.panel.element.style.height = `${Math.min(LARGEST_PANEL, Math.max(40, height))}px`
      this.place()
    }
  }

  private watchPanel(element: HTMLElement, token: string): void {
    let wasClear = false
    this.watchingPanel = setInterval(() => {
      const isClear = this.cover.isInPlainSight(element)
      if (isClear !== wasClear) void askBackground('panel-sight', { token, isClear }).catch(() => {})
      wasClear = isClear
    }, LOOK_EVERY_MS)
  }

  private closePanel(): void {
    if (!this.panel) return
    clearInterval(this.watchingPanel)
    this.panel.element.remove()
    this.panel = null
    clearTimeout(this.leaving)
    this.leaving = setTimeout(() => {
      this.leaving = undefined
      if (!this.panel && !this.isBusy) this.hide()
    }, TICK_MS)
  }

  private isWherePlaced(): boolean {
    const { x, y, width, height } = this.button.getBoundingClientRect()
    const { left, top } = this.placed
    return Math.abs(x - left) <= 1 && Math.abs(y - top) <= 1 && Math.round(width) === MARK && Math.round(height) === MARK && performance.now() - this.placed.since >= STILL_MS
  }
}

const contains = ({ left, top, right, bottom }: DOMRect, { x, y }: Point) => x >= left - 4 && x <= right + 4 && y >= top - 4 && y <= bottom + 4

function thumbOf(element: Element): Thumb {
  const source = element as HTMLImageElement | HTMLVideoElement
  const [width, height] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight]
  const { x, y, width: shownWidth, height: shownHeight } = element.getBoundingClientRect()
  const thumb: Thumb = { address: '', rect: window === top ? { x, y, width: shownWidth, height: shownHeight } : null, viewWidth: innerWidth }
  if (!width || !height) return { ...thumb, rect: null }
  const canvas = make('canvas', { width: '120', height: '80' })
  const scale = Math.max(120 / width, 80 / height)
  try {
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(source, (width - 120 / scale) / 2, (height - 80 / scale) / 2, 120 / scale, 80 / scale, 0, 0, 120, 80)
    return { ...thumb, address: canvas.toDataURL('image/jpeg', 0.85) }
  } catch {
    return thumb
  }
}
