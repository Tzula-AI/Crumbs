import type { Rect } from '@shared/capture'
import { isStreamList } from '../streams/lists'

export type MediaElement = HTMLVideoElement | HTMLAudioElement

export interface MediaFacts {
  kind: 'video' | 'sound'
  how: 'file' | 'record' | 'protected'
  address: string
  poster: string
}

const LONGEST_MS = 60_000
const SEEK_DEADLINE_MS = 2000
const encrypted = new WeakSet<Element>()

export const isMedia = (element: Element | undefined): element is MediaElement => element?.localName === 'video' || element?.localName === 'audio'

export function watchForProtection(): void {
  addEventListener('encrypted', ({ target, isTrusted }) => { if (isTrusted && target instanceof Element) encrypted.add(target) }, true)
}

export const isProtected = (media: HTMLMediaElement) => !!media.mediaKeys || encrypted.has(media)

function factsOf(media: MediaElement): MediaFacts {
  const kind = media.localName === 'video' ? 'video' : 'sound'
  const metaPoster = document.querySelector<HTMLMetaElement>('meta[property="og:image"], meta[name="twitter:image"]')?.content ?? ''
  const poster = (media instanceof HTMLVideoElement && media.poster) || (metaPoster && URL.parse(metaPoster, document.baseURI)?.href) || ''
  const address = media.srcObject ? '' : media.currentSrc || media.src || [...media.querySelectorAll('source')].map(({ src }) => src).toSorted((one, other) => Number(isStreamList(one)) - Number(isStreamList(other)))[0] || ''
  const isFile = /^(https?|blob|data):/.test(address) && !isStreamList(address)
  return { kind, how: isProtected(media) ? 'protected' : isFile ? 'file' : 'record', address: isFile ? address : '', poster }
}

export async function planFor(media: MediaElement): Promise<MediaFacts> {
  const facts = factsOf(media)
  if (facts.how !== 'file' || !facts.address.startsWith('blob:')) return facts
  const isWholeFile = await fetch(facts.address).then(async ({ body }) => (await body?.cancel(), true), () => false)
  return isWholeFile ? facts : { ...facts, how: 'record', address: '' }
}

export class LoopPlayer {
  private readonly before: { time: number; paused: boolean; loop: boolean; rate: number; controls: boolean }
  private isPlaying = false

  constructor(private readonly media: MediaElement) {
    this.before = { time: media.currentTime, paused: media.paused, loop: media.loop, rate: media.playbackRate, controls: media.controls }
  }

  async prepare(): Promise<{ limitMs: number; region: Rect | null }> {
    const { media } = this
    const isVideo = media.localName === 'video'
    if (isVideo) {
      const { top, bottom, left, right } = media.getBoundingClientRect()
      if (top < 0 || left < 0 || bottom > innerHeight || right > innerWidth) media.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      media.controls = false
    }
    media.pause()
    media.loop = false
    media.playbackRate = 1
    const isLive = !Number.isFinite(media.duration)
    if (!isLive && media.currentTime !== 0) {
      const { promise, resolve } = Promise.withResolvers<void>()
      const timer = setTimeout(resolve, SEEK_DEADLINE_MS)
      media.addEventListener('seeked', () => resolve(), { once: true })
      media.currentTime = 0
      await promise
      clearTimeout(timer)
    }
    const { x, y, width, height } = media.getBoundingClientRect()
    const [left, top] = [Math.max(0, x), Math.max(0, y)]
    const region = { x: left, y: top, width: Math.min(innerWidth, x + width) - left, height: Math.min(innerHeight, y + height) - top }
    if (isVideo && (region.width < 16 || region.height < 16)) throw new Error('This video is not visible.')
    return { limitMs: isLive ? LONGEST_MS : Math.min(LONGEST_MS, Math.max(500, media.duration * 1000)), region: isVideo ? region : null }
  }

  async play(limitMs: number): Promise<void> {
    const { media } = this
    const { promise, resolve } = Promise.withResolvers<void>()
    media.addEventListener('ended', () => resolve(), { once: true })
    this.isPlaying = true
    await media.play().catch(() => {
      media.muted = true
      return media.play()
    })
    const stalled = setTimeout(resolve, limitMs + 500)
    await promise
    clearTimeout(stalled)
  }

  restore(): void {
    const { media, before } = this
    media.loop = before.loop
    media.playbackRate = before.rate
    media.controls = before.controls
    if (Number.isFinite(media.duration)) media.currentTime = before.time
    if (before.paused) media.pause()
    else if (this.isPlaying || media.paused) void media.play().catch(() => {})
  }
}
