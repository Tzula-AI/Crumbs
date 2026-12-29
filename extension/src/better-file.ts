import { Input, MP4, QTFF, UrlSource, WEBM } from 'mediabunny'
import { videoOriginals } from './larger'
import type { MediaAround } from './page/loaded'
import { isStreamList } from './streams/lists'
import { isSameShape } from './streams/match'

interface Measured {
  address: string
  duration: number
  width: number
  height: number
  hasSound: boolean
  isOriginal?: boolean
}

const PLAYABLE = ['avc', 'vp9', 'av1', 'vp8']
const MOST_MEASURED = 10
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
  const same = others.filter((other) => Math.abs(other.duration - playing.duration) <= SAME_LENGTH_S && isSameShape(other, playing) && (other.hasSound || !playing.hasSound))
  return [playing, ...same].reduce((best, other) => (area(other) > area(best) || (other.isOriginal && area(other) === area(best)) ? other : best)).address
}

export async function betterFile(playing: string, { sources, player }: MediaAround, family: string[]): Promise<string> {
  const originals = videoOriginals(playing)
  const others = [...new Set([...originals, ...sources, ...family])].filter((address) => address !== playing && !isStreamList(address)).slice(0, MOST_MEASURED)
  if (!others.length || player.duration === 'endless') return playing
  const [now, ...found] = await Promise.all([playing, ...others].map(measure))
  return now ? largestSame(now, found.flatMap((other) => (other ? { ...other, isOriginal: originals.includes(other.address) } : []))) : playing
}
