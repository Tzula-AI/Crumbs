import type { Described, PageFacts, WebPart } from '@shared/bridge'
import type { Point, Rect } from '@shared/capture'
import { answerWith, askBackground, isCall } from '../messages'
import { describeComponent } from './describe'
import { aroundMedia, soundsHere, watchLoading } from './loaded'
import { Mark } from './mark'
import { isMedia, isProtected, LoopPlayer, planFor, watchForProtection, type MediaFacts } from './media'
import { offeredPicture, type OfferedPicture } from './offered'
import { frameDocument, isElement, partsAt, pictureAddress } from './parts'
import type { SoundsHere } from '../playing-sound'
import type { PanelNews } from '../panel-messages'
import { ScreenMap } from './screen'
import { ScrollingPicture, scrollerAt, type StitchPlan } from './scroll'

export type DescribedHere = Exclude<Described, { as: 'picture' }> | { as: 'picture'; offered: OfferedPicture; page: PageFacts }

const PIECE_BYTES = 384 * 1024
const NOT_HERE = 'This part of the page is gone.'

const map = new ScreenMap()
const ids = new WeakMap<Element, string>()
const elements = new Map<string, WeakRef<Element>>()
const blobs = new Map<string, Blob>()
let player: LoopPlayer | null = null
let scrolling: ScrollingPicture | null = null
const thisPage = crypto.getRandomValues(new Uint32Array(2)).join('-')
let count = 0

const mark = new Mark({
  howToSave: async (element) => (isMedia(element) ? await askBackground<'file' | 'record' | 'protected'>('how-to-save', { id: idOf(element) }) : 'file'),
  save: (element, thumb) => askBackground('start-save', { id: idOf(element), thumb })
})
const isOwn = (element: Element) => element === mark.host

function idOf(element: Element): string {
  let id = ids.get(element)
  if (!id) {
    id = `${thisPage}-${++count}`
    ids.set(element, id)
    elements.set(id, new WeakRef(element))
  }
  return id
}

function elementOf(id: string): Element {
  const element = elements.get(id)?.deref()
  if (element?.isConnected) return element
  elements.delete(id)
  throw new Error(NOT_HERE)
}

function mediaOf(id: string) {
  const element = elementOf(id)
  if (!isMedia(element)) throw new Error(NOT_HERE)
  return element
}

function withHosts(element: Element): Element[] {
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? [element, ...withHosts(root.host)] : [element]
}

function pageFacts(): PageFacts {
  const siteName = document.querySelector<HTMLMetaElement>('meta[property="og:site_name"], meta[name="application-name"]')?.content.trim() ?? ''
  return { url: location.href, title: document.title, siteName: siteName.slice(0, 80) }
}

function describe(id: string, wantsText: boolean): DescribedHere {
  const page = pageFacts()
  const element = elementOf(id)
  if (element === document.documentElement) return { as: 'page', page }
  if (wantsText) return { as: 'text', text: (element as HTMLElement).innerText?.trim() || element.textContent?.trim() || '', page }
  const isPicture = ['img', 'picture'].includes(element.localName) || (!element.childElementCount && !element.textContent?.trim() && pictureAddress(element) !== '' && element.localName !== 'svg')
  if (isPicture) return { as: 'picture', offered: offeredPicture(element), page }
  if (isMedia(element) || element.localName === 'canvas' || frameDocument(element)) return { as: 'page', page }
  const part = names.get(element) ?? 'Part'
  return { as: 'component', component: describeComponent(element, part, page.siteName || location.hostname.replace(/^www\./, '')), page }
}

const names = new WeakMap<Element, string>()

const handlers = {
  'panel-news': (news: PanelNews) => mark.followPanel(news),
  facts: pageFacts,
  parts({ point, zoom, frame }: { point: Point; zoom: number; frame?: Rect }): WebPart[] | null {
    const found = partsAt(map.toPage(point, zoom, frame), isOwn)
    if (!found.length) return null
    return found.map(({ element, kind, name, bounds }) => {
      names.set(element, name)
      return { id: idOf(element), kind, name, bounds: map.toScreen(bounds, zoom, frame) }
    })
  },
  describe: ({ id, wantsText }: { id: string; wantsText: boolean }) => describe(id, wantsText),
  scrolling({ point, zoom, frame }: { point: Point; zoom: number; frame?: Rect }): WebPart | null {
    const here = map.toPage(point, zoom, frame)
    if (here.x < 0 || here.y < 0 || here.x >= innerWidth || here.y >= innerHeight) return null
    const scroller = scrollerAt(here, isOwn)
    if (!scroller) return null
    const isPage = scroller === document.scrollingElement
    const { x, y } = scroller.getBoundingClientRect()
    const bounds: Rect = { x: isPage ? 0 : x, y: isPage ? 0 : y, width: scroller.clientWidth, height: isPage ? innerHeight : scroller.clientHeight }
    return { id: idOf(scroller), kind: 'page', name: 'Scrolling page', bounds: map.toScreen(bounds, zoom, frame) }
  },
  'stitch-begin'({ id }: { id: string }): StitchPlan {
    scrolling?.end()
    mark.hide()
    const middle = { x: innerWidth / 2, y: innerHeight / 2 }
    scrolling = new ScrollingPicture(id ? elementOf(id) : scrollerAt(middle, isOwn) ?? document.scrollingElement ?? document.documentElement)
    return scrolling.begin()
  },
  'stitch-step': ({ top }: { top: number }) => scrolling!.step(top),
  'stitch-end'() {
    scrolling?.end()
    scrolling = null
  },
  picture: ({ id }: { id: string }) => offeredPicture(elementOf(id)),
  media: ({ id }: { id: string }): Promise<MediaFacts> | null => {
    const element = elementOf(id)
    return isMedia(element) ? planFor(element) : null
  },
  'media-around': ({ id }: { id: string }) => aroundMedia(mediaOf(id)),
  'media-tag'({ id, attribute, tag }: { id: string; attribute: string; tag: string }) {
    for (const element of withHosts(elementOf(id))) element.setAttribute(attribute, tag)
  },
  'media-untag'({ id, attribute }: { id: string; attribute: string }) {
    for (const element of withHosts(elementOf(id))) element.removeAttribute(attribute)
  },
  async 'media-prepare'({ id, zoom }: { id: string; zoom: number }) {
    player?.restore()
    mark.setConcealed(true)
    player = new LoopPlayer(mediaOf(id))
    const { limitMs, region } = await player.prepare()
    return { limitMs, region: region && map.toScreen(region, zoom) }
  },
  'media-play': ({ limitMs }: { limitMs: number }) => player?.play(limitMs),
  'media-restore'() {
    mark.setConcealed(false)
    player?.restore()
    player = null
  },
  async 'blob-open'({ address }: { address: string }) {
    const blob = await fetch(address).then((response) => response.blob(), () => null)
    if (!blob?.size) return null
    blobs.set(address, blob)
    return { size: blob.size, mime: blob.type }
  },
  async 'blob-piece'({ address, from }: { address: string; from: number }) {
    const piece = blobs.get(address)?.slice(from, from + PIECE_BYTES)
    if (!piece) throw new Error(NOT_HERE)
    const reader = new FileReader()
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(piece)
    return promise
  },
  'blob-close': ({ address }: { address: string }) => void blobs.delete(address)
}

const started = globalThis as { crumbsStarted?: boolean; crumbsSounds?: () => SoundsHere }
if (!started.crumbsStarted) {
  started.crumbsStarted = true
  started.crumbsSounds = () => soundsHere(isProtected)
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !isCall(message) || !Object.hasOwn(handlers, message.crumbs)) return
    const run = handlers[message.crumbs as keyof typeof handlers] as (value: unknown) => unknown
    answerWith(() => run(message.with), reply)
    return true
  })
  map.watch()
  watchForProtection()
  watchLoading()
  void askBackground<boolean>('may-show-mark').then((mayShow) => { if (mayShow && isElement(document.documentElement)) mark.watch() }, () => {})
}
