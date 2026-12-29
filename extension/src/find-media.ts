import type { MediaFacts } from './page/media'
import type { MediaAround } from './page/loaded'
import type { AskPage } from './files'
import { bestVideo, pageDataNear, type PageData } from './original'
import { betterFile } from './better-file'
import { videoOriginals } from './larger'
import { isStreamList, readStream, type Stream } from './streams/lists'
import { streamOf } from './streams/match'

export interface MediaPlan extends Omit<MediaFacts, 'how'> {
  how: MediaFacts['how'] | 'stream'
  stream?: Stream
  isLive?: boolean
  mayRecord?: boolean
}

export interface Place {
  tabId: number
  frameId: number
  id: string
}

const MOST_LISTS = 12
const LISTS_DEADLINE_MS = 2500
const OFF_LIMITS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com)$/i

export const isOffLimits = (address: string) => OFF_LIMITS.test(URL.parse(address)?.hostname ?? '')

async function streamFor(around: MediaAround, data: PageData | null): Promise<Stream | null> {
  const near = new Set([...[around.own, ...around.sources].filter(isStreamList), ...(data?.near ?? [])])
  const candidates = [...new Set([...near, ...around.loaded.toReversed(), ...(data?.mentioned ?? [])])].filter((address) => !isOffLimits(address)).slice(0, MOST_LISTS)
  const signal = AbortSignal.timeout(LISTS_DEADLINE_MS)
  const read = await Promise.all(candidates.map(async (address) => ({ address, stream: await readStream(address, signal) })))
  const streams = new Map<string, Stream>()
  const nearby = new Set<string>()
  for (const { address, stream } of read) {
    if (!stream) continue
    streams.set(stream.address, stream)
    if (near.has(address)) nearby.add(stream.address)
  }
  return streamOf(around.player, around.others, [...streams.values()], nearby)
}

export async function planOf(place: Place, pageUrl: string, ask: AskPage): Promise<MediaPlan | null> {
  const facts = await ask<MediaFacts | null>('media', { id: place.id })
  if (!facts || facts.how === 'protected' || isOffLimits(pageUrl)) return facts
  const around = await ask<MediaAround>('media-around', { id: place.id })
  if (isOffLimits(around.frame)) return facts
  const data = await pageDataNear(place.tabId, place.frameId, place.id, ask)
  if (facts.how === 'file') {
    const address = facts.kind === 'video' && /^https?:/.test(facts.address) ? await betterFile(facts.address, around, data?.family ?? []) : facts.address
    return { ...facts, address }
  }
  const whole = facts.kind === 'video' && data ? bestVideo(data) : ''
  if (whole) return { ...facts, how: 'file', address: whole, mayRecord: true }
  const stream = await streamFor(around, data)
  if (stream?.isProtected) return { ...facts, how: 'protected' }
  const [original] = around.own || stream ? [] : videoOriginals(data?.poster ?? '')
  if (original) return { ...facts, how: 'file', address: original, mayRecord: true }
  const isLive = stream?.isLive || around.player.duration === 'endless'
  return stream && !stream.isLive ? { ...facts, how: 'stream', stream } : { ...facts, isLive }
}
