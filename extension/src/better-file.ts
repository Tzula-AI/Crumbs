import { Input, MP4, QTFF, UrlSource, WEBM } from 'mediabunny'
import type { MediaAround } from './page/loaded'
import { isSameShape } from './streams/match'

interface Measured {
  address: string
  duration: number
  width: number
  height: number
  hasSound: boolean
}

const PLAYABLE = ['avc', 'vp9', 'av1', 'vp8']
const SAME_LENGTH_S = 0.5
const LOOK_DEADLINE_MS = 2000

async function measure(address: string): Promise<Measured | null> {
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new UrlSource(address, { requestInit: { credentials: 'include' }, getRetryDelay: () => null, maxCacheSize: 4 * 1024 * 1024 }) })
  const timer = setTimeout(() => input.dispose(), LOOK_DEADLINE_MS)
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !PLAYABLE.includes((await track.getCodec()) ?? '')) return null
    const duration = (await input.getDurationFromMetadata()) ?? 0
    return { address, duration, width: await track.getDisplayWidth(), height: await track.getDisplayHeight(), hasSound: (await input.getPrimaryAudioTrack()) !== null }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    input.dispose()
  }
}

export function largestSame(playing: Measured, others: Measured[]): string {
  const area = ({ width, height }: Measured) => width * height
  return others
    .filter((other) => Math.abs(other.duration - playing.duration) <= SAME_LENGTH_S && isSameShape(other, playing) && (other.hasSound || !playing.hasSound))
    .reduce((best, other) => (area(other) > area(best) ? other : best), playing).address
}

export async function betterFile(playing: string, { sources, player }: MediaAround, family: string[]): Promise<string> {
  const others = [...new Set([...sources, ...family])].filter((address) => address !== playing)
  if (!others.length || !Number.isFinite(player.duration)) return playing
  const [now, ...found] = await Promise.all([playing, ...others].map(measure))
  return now ? largestSame(now, found.filter((other) => other !== null)) : playing
}
