import type { Point, Rect } from '@shared/capture'
import type { WebPart } from '@shared/bridge'

export interface Spot {
  element: Element
  dx: number
  dy: number
}

type Kind = WebPart['kind']

interface Found extends Spot {
  kind: Kind
  name: string
  strength: number
  bounds: Rect
}

interface Looked extends Spot {
  style: CSSStyleDeclaration
  rect: Rect
}

const SAME_EDGE = 2
const SMALLEST = 8
const ICON_EDGE = 64
const BUTTON = { width: 420, height: 84 }
const MOST_LEVELS = 8
const TEXT_SLACK = 6
const TEXT_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote', 'figcaption', 'dt', 'dd', 'label', 'pre', 'caption', 'time', 'address'])
const LANDMARKS = new Set(['header', 'footer', 'nav', 'main', 'section', 'aside'])
const LANDMARK_ROLES = new Set(['banner', 'contentinfo', 'navigation', 'main', 'region', 'complementary', 'search'])
const REPEATED = new Set(['article', 'li', 'tr', 'dialog', 'details', 'figure', 'fieldset', 'table'])
const MEDIA = new Set<Kind>(['picture', 'video', 'sound', 'icon'])

export const isElement = (node: unknown): node is Element => typeof node === 'object' && node !== null && 'nodeType' in node && node.nodeType === 1
export const styleOf = (element: Element, pseudo?: string) => element.ownerDocument.defaultView!.getComputedStyle(element, pseudo)
const isClear = (color: string) => color === 'transparent' || /^(rgba\(.*,\s*0\)|.*\/\s*0\))$/.test(color)
const areaOf = ({ width, height }: Rect) => width * height

export function hasOwnText(element: Element): boolean {
  for (const node of element.childNodes) if (node.nodeType === 3 && node.nodeValue?.trim()) return true
  return false
}

export function frameDocument(element: Element): Document | null {
  if (element.localName !== 'iframe') return null
  try {
    return (element as HTMLIFrameElement).contentDocument
  } catch {
    return null
  }
}

export function frameOffset(frame: Element): Point {
  const { left, top } = frame.getBoundingClientRect()
  const { paddingLeft, paddingTop } = styleOf(frame)
  return { x: left + frame.clientLeft + parseFloat(paddingLeft), y: top + frame.clientTop + parseFloat(paddingTop) }
}

function backgroundPicture(style: CSSStyleDeclaration): string {
  return /url\("(.+?)"\)/.exec(style.backgroundImage)?.[1] ?? ''
}

function ownKind(element: Element): Kind | null {
  switch (element.localName) {
    case 'video': return 'video'
    case 'audio': return 'sound'
    case 'img': case 'canvas': case 'picture': return 'picture'
    case 'svg': {
      const { width, height } = element.getBoundingClientRect()
      return Math.max(width, height) <= ICON_EDGE ? 'icon' : 'picture'
    }
    default: return null
  }
}

function hasPaint(element: Element): boolean {
  if (ownKind(element) || hasOwnText(element)) return true
  const style = styleOf(element)
  return !isClear(style.backgroundColor) || style.backgroundImage !== 'none'
}

function topmost(stack: Element[]): Element | undefined {
  for (const element of stack) {
    if (ownKind(element)) return element
    if (hasPaint(element)) break
  }
  return stack[0]
}

export function deepestAt(root: Document | ShadowRoot, point: Point, isOwn: (element: Element) => boolean, dx = 0, dy = 0): Spot | null {
  const stack = root.elementsFromPoint(point.x, point.y).filter((element) => element.getRootNode() === root && !isOwn(element))
  let element = topmost(stack)
  if (!element) return null
  element = element.closest('svg') ?? element
  if (element.shadowRoot) {
    const inside = deepestAt(element.shadowRoot, point, isOwn, dx, dy)
    if (inside) return inside
  }
  const inner = frameDocument(element)
  if (inner) {
    const offset = frameOffset(element)
    const inside = deepestAt(inner, { x: point.x - offset.x, y: point.y - offset.y }, isOwn, dx + offset.x, dy + offset.y)
    if (inside) return inside
  }
  return { element, dx, dy }
}

export function parentOf({ element, dx, dy }: Spot): Spot | null {
  const parent = element.assignedSlot ?? element.parentElement
  if (parent) return { element: parent, dx, dy }
  const root = element.getRootNode()
  if ('host' in root) return { element: (root as ShadowRoot).host, dx, dy }
  const frame = element.ownerDocument.defaultView?.frameElement
  if (!frame) return null
  const offset = frameOffset(frame)
  return { element: frame, dx: dx - offset.x, dy: dy - offset.y }
}

export function boundsOf({ element, dx, dy }: Spot): Rect {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { x: left + dx, y: top + dy, width, height }
}

function shared(one: Rect, other: Rect): Rect {
  const x = Math.max(one.x, other.x)
  const y = Math.max(one.y, other.y)
  return { x, y, width: Math.min(one.x + one.width, other.x + other.width) - x, height: Math.min(one.y + one.height, other.y + other.height) - y }
}

function isSame(one: Rect, other: Rect): boolean {
  return Math.abs(one.x - other.x) <= SAME_EDGE && Math.abs(one.y - other.y) <= SAME_EDGE
    && Math.abs(one.x + one.width - other.x - other.width) <= SAME_EDGE && Math.abs(one.y + one.height - other.y - other.height) <= SAME_EDGE
}

function hasEdge(style: CSSStyleDeclaration): boolean {
  if (style.boxShadow !== 'none') return true
  return (['Top', 'Right', 'Bottom', 'Left'] as const).filter((side) =>
    parseFloat(style[`border${side}Width`]) > 0 && !isClear(style[`border${side}Color`])).length === 4
}

function hasSurface(looked: Looked, above: readonly Looked[]): boolean {
  const { style } = looked
  if (hasEdge(style) || style.backgroundImage !== 'none') return true
  if (isClear(style.backgroundColor)) return false
  const behind = above.find((other) => !isClear(other.style.backgroundColor))
  return behind?.style.backgroundColor !== style.backgroundColor
}

function isRepeated(element: Element): boolean {
  if (REPEATED.has(element.localName)) return true
  const next = element.nextElementSibling ?? element.previousElementSibling
  return !!next && element.className !== '' && next.localName === element.localName && next.className === element.className
}

function isTextBlock(element: Element, style: CSSStyleDeclaration): boolean {
  if (TEXT_TAGS.has(element.localName)) return !!element.textContent?.trim()
  if (!hasOwnText(element)) return false
  return !style.display.startsWith('inline') || !element.parentElement || !hasOwnText(element.parentElement)
}

function isButton(element: Element, looked: Looked, above: readonly Looked[]): boolean {
  const { localName } = element
  if (localName === 'button' || localName === 'summary' || element.getAttribute('role') === 'button') return true
  if (localName === 'input') return /^(button|submit|reset)$/.test((element as HTMLInputElement).type)
  const { width, height } = looked.rect
  return localName === 'a' && width <= BUTTON.width && height <= BUTTON.height && looked.style.display !== 'inline' && hasSurface(looked, above)
}

function describe(looked: Looked, above: readonly Looked[], point: Point, view: Rect): Omit<Found, keyof Spot | 'bounds'> & { bounds?: Rect } | null {
  const { element, style, rect } = looked
  const { localName } = element
  if (localName === 'html' || localName === 'body' || localName === 'slot' || (element.namespaceURI?.endsWith('svg') && localName !== 'svg')) return null
  const media = ownKind(element)
  if (media) return { kind: media, name: { icon: 'Icon', video: 'Video', sound: 'Sound', picture: 'Picture' }[media as 'icon'], strength: 4 }
  if (isButton(element, looked, above)) return { kind: 'button', name: 'Button', strength: 4 }
  if (localName === 'input' || localName === 'textarea' || localName === 'select') return { kind: 'button', name: 'Field', strength: 4 }

  const surface = hasSurface(looked, above)
  if (surface && backgroundPicture(style) && !element.textContent?.trim()) return { kind: 'picture', name: 'Picture', strength: 4 }
  if (!surface && isTextBlock(element, style)) {
    const range = element.ownerDocument.createRange()
    range.selectNodeContents(element)
    const words = range.getBoundingClientRect()
    const bounds = { x: words.left + looked.dx, y: words.top + looked.dy, width: words.width, height: words.height }
    const isOver = point.x >= bounds.x - TEXT_SLACK && point.x <= bounds.x + bounds.width + TEXT_SLACK && point.y >= bounds.y - TEXT_SLACK && point.y <= bounds.y + bounds.height + TEXT_SLACK
    return isOver ? { kind: 'text', name: 'Text', strength: 3, bounds } : null
  }
  if (style.display === 'inline' || style.display === 'contents') return null

  const isLarge = rect.width >= view.width * 0.6 && rect.height >= view.height * 0.4
  const isLandmark = LANDMARKS.has(localName) || LANDMARK_ROLES.has(element.getAttribute('role') ?? '')
  if (surface && !isLarge && !(isLandmark && rect.width >= view.width * 0.6)) return { kind: 'card', name: 'Card', strength: 2 }
  if (isLandmark || (surface && isLarge)) return { kind: 'section', name: 'Section', strength: surface ? 2 : 1 }
  if (isRepeated(element) && rect.height >= 24 && !isLarge) return { kind: 'card', name: 'Card', strength: 1 }
  if (rect.width >= view.width * 0.35 && rect.height >= 120) return { kind: 'section', name: 'Section', strength: 0 }
  return null
}

export function partsAt(point: Point, isOwn: (element: Element) => boolean): (Omit<Found, 'strength'>)[] {
  const view: Rect = { x: 0, y: 0, width: document.documentElement.clientWidth || innerWidth, height: document.documentElement.clientHeight || innerHeight }
  if (point.x < 0 || point.y < 0 || point.x >= innerWidth || point.y >= innerHeight) return []
  const upwards: Looked[] = []
  for (let spot = deepestAt(document, point, isOwn); spot; spot = parentOf(spot)) upwards.push({ ...spot, style: styleOf(spot.element), rect: boundsOf(spot) })

  const visible: Rect[] = []
  let clip = view
  for (let index = upwards.length - 1; index >= 0; index--) {
    const { element, style, rect } = upwards[index]
    if (style.position === 'fixed' && element.ownerDocument === document) clip = view
    visible[index] = shared(rect, clip)
    const isRoot = element.localName === 'html' || element.localName === 'body'
    if (!isRoot && (style.overflowX !== 'visible' || element.localName === 'iframe')) clip = visible[index]
  }

  let chain: Found[] = []
  upwards.forEach((looked, index) => {
    const found = describe(looked, upwards.slice(index + 1), point, view)
    if (!found) return
    const bounds = found.bounds ? shared(found.bounds, visible[index]) : visible[index]
    if (bounds.width < SMALLEST || bounds.height < SMALLEST) return
    const { element, dx, dy } = looked
    const next: Found = { element, dx, dy, ...found, bounds }
    if (next.kind === 'button') chain = chain.filter(({ kind }) => MEDIA.has(kind))
    const last = chain.at(-1)
    if (last && isSame(last.bounds, bounds)) {
      if (next.strength > last.strength && last.kind !== 'text') chain[chain.length - 1] = next
      return
    }
    if (last && areaOf(bounds) < areaOf(last.bounds)) return
    chain.push(next)
  })
  const video = document.elementsFromPoint(point.x, point.y).find((element) => element.localName === 'video')
  if (video && !chain.some(({ element }) => element === video)) {
    const rect = shared(boundsOf({ element: video, dx: 0, dy: 0 }), view)
    const found: Found = { element: video, dx: 0, dy: 0, kind: 'video', name: 'Video', strength: 4, bounds: rect }
    const at = chain.findIndex(({ bounds }) => areaOf(bounds) >= areaOf(rect) || isSame(bounds, rect))
    chain.splice(at < 0 ? chain.length : at, at >= 0 && isSame(chain[at].bounds, rect) ? 1 : 0, found)
  }
  while (chain.length > MOST_LEVELS) {
    const weakest = chain.slice(1).reduce((least, found) => (found.strength < least.strength ? found : least))
    chain.splice(chain.indexOf(weakest), 1)
  }
  chain = chain.filter(({ bounds }) => !isSame(bounds, view))
  return [...chain, { element: document.documentElement, dx: 0, dy: 0, kind: 'page', name: 'Page', strength: 5, bounds: view }]
}

export function pictureAddress(element: Element): string {
  if (element.localName === 'picture') return pictureAddress(element.querySelector('img') ?? element.ownerDocument.createElement('img'))
  if (element.localName !== 'img') return backgroundPicture(styleOf(element))
  const image = element as HTMLImageElement
  const widest = [...image.srcset.matchAll(/(\S+)\s+(\d+(?:\.\d+)?)(w|x)(?:,|\s|$)/g)]
    .map(([, address, size]) => ({ address, size: Number(size) }))
    .reduce((best, candidate) => (candidate.size > best.size ? candidate : best), { address: '', size: 0 })
  return widest.address ? new URL(widest.address, image.baseURI).href : image.currentSrc || image.src
}
