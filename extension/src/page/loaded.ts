import { isStreamList } from '../streams/lists'
import type { SoundsHere } from '../playing-sound'
import type { Player } from '../streams/match'

const MOST_KEPT = 300
const LIST_TYPE = /mpegurl|dash\+xml/i

const SOUND_FILE = /^https?:[^?#]*\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)(?:[?#]|$)/i
const OTHER_MEDIA = /^https?:[^?#]*\.(mp4|m4v|m4s|webm|mov|ts|cmf[av])(?:[?#]|$)/i

const lists = new Set<string>()
const sounds = new Set<string>()
const otherMedia = new Set<string>()

function keep(kept: Set<string>, address: string): void {
  kept.delete(address)
  kept.add(address)
  if (kept.size > MOST_KEPT) kept.delete(kept.values().next().value!)
}

export function watchLoading(): void {
  new PerformanceObserver((seen) => {
    for (const entry of seen.getEntries()) {
      const type = (entry as PerformanceResourceTiming & { contentType?: string }).contentType ?? ''
      if (isStreamList(entry.name) || LIST_TYPE.test(type)) keep(lists, entry.name)
      else if (SOUND_FILE.test(entry.name) || type.startsWith('audio/')) keep(sounds, entry.name)
      else if (OTHER_MEDIA.test(entry.name) || type.startsWith('video/')) keep(otherMedia, entry.name)
    }
  }).observe({ type: 'resource', buffered: true })
}

const lengthOf = ({ duration }: HTMLMediaElement) => (Number.isNaN(duration) ? 'unknown' : duration === Infinity ? 'endless' : duration)
const playerOf = (media: HTMLMediaElement): Player => ({ duration: lengthOf(media), width: media instanceof HTMLVideoElement ? media.videoWidth : 0, height: media instanceof HTMLVideoElement ? media.videoHeight : 0 })

function playersIn(root: Document | ShadowRoot): HTMLMediaElement[] {
  return [...root.querySelectorAll('*')].flatMap((element) => [
    ...(element instanceof HTMLMediaElement ? [element] : []),
    ...(element.shadowRoot ? playersIn(element.shadowRoot) : [])
  ])
}

export function soundsHere(isProtected: (media: HTMLMediaElement) => boolean): SoundsHere {
  const all = playersIn(document)
  const heard = all.filter((media) => !media.paused && !media.muted && media.volume > 0)
  const silent = new Set(all.filter((media) => !heard.includes(media)).map(({ currentSrc }) => currentSrc))
  return {
    frame: location.href,
    playing: heard.map((media) => (media.srcObject || isProtected(media) ? 'unknown' : media.currentSrc)),
    sounds: [...sounds].filter((address) => !silent.has(address)),
    hasOther: lists.size > 0 || [...otherMedia].some((address) => !silent.has(address))
  }
}

export interface MediaAround {
  frame: string
  own: string
  loaded: string[]
  player: Player
  others: Player[]
  sources: string[]
}

export function aroundMedia(media: HTMLMediaElement): MediaAround {
  const own = media.srcObject ? '' : media.currentSrc || media.src
  return {
    frame: location.href, own, player: playerOf(media), loaded: [...lists],
    others: playersIn(document).filter((other) => other !== media).map(playerOf),
    sources: [...media.querySelectorAll('source')].map(({ src }) => src).filter((address) => /^https?:/.test(address))
  }
}
