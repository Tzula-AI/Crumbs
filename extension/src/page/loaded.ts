import { isStreamList } from '../streams/lists'
import type { Player } from '../streams/match'

const MOST_KEPT = 300
const LIST_TYPE = /mpegurl|dash\+xml/i

const lists = new Set<string>()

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
    }
  }).observe({ type: 'resource', buffered: true })
}

const playerOf = (media: HTMLMediaElement): Player => ({ duration: media.duration, width: media instanceof HTMLVideoElement ? media.videoWidth : 0, height: media instanceof HTMLVideoElement ? media.videoHeight : 0 })

function playersIn(root: Document | ShadowRoot): HTMLMediaElement[] {
  return [...root.querySelectorAll('*')].flatMap((element) => [
    ...(element instanceof HTMLMediaElement ? [element] : []),
    ...(element.shadowRoot ? playersIn(element.shadowRoot) : [])
  ])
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
    others: playersIn(document).filter((other) => other !== media && other.readyState > 0).map(playerOf),
    sources: [...media.querySelectorAll('source')].map(({ src }) => src).filter((address) => /^https?:/.test(address))
  }
}
