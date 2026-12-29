import type { Stream } from './lists'

export interface Player {
  duration: number | 'unknown' | 'endless'
  width: number
  height: number
}

const SAME_LENGTH_S = 1
const SAME_LENGTH_SHARE = 0.003
const SAME_SHAPE = 0.03

export const isSameLength = (one: number, other: number) => Math.abs(one - other) <= Math.max(SAME_LENGTH_S, one * SAME_LENGTH_SHARE)

export function isSameShape(one: { width: number; height: number }, other: { width: number; height: number }): boolean {
  if (!one.width || !one.height || !other.width || !other.height) return true
  return Math.abs(one.width / one.height / (other.width / other.height) - 1) <= SAME_SHAPE
}

function fits(player: Player, stream: Stream, mayBeUnplayed = false): boolean {
  const { duration } = player
  if (duration === 'unknown') return mayBeUnplayed
  if (stream.isLive || duration === 'endless') return stream.isLive && duration === 'endless'
  return isSameLength(duration, stream.duration) && (!stream.sizes.length || stream.sizes.some((size) => isSameShape(player, size)))
}

const idsIn = (address: string) => new Set((URL.parse(address)?.pathname ?? '').split(/[/=~,;&]+|%2F/i).filter((part) => part.length >= 8 && /\d/.test(part) && !/\.(m3u8|mpd)$/i.test(part)))
const largestIn = ({ sizes }: Stream) => Math.max(0, ...sizes.map(({ width, height }) => width * height))

function oneFilm(fitting: Stream[], known: Stream[]): Stream | null {
  if (!fitting.length) return null
  const elsewhere = new Set(known.filter((stream) => !fitting.includes(stream)).flatMap(({ address }) => [...idsIn(address)]))
  const [first, ...rest] = fitting.map(({ address }) => idsIn(address))
  const isOne = !rest.length || [...first].some((id) => !elsewhere.has(id) && rest.every((ids) => ids.has(id)))
  if (!isOne) return null
  return fitting.find(({ isProtected }) => isProtected) ?? fitting.reduce((best, stream) => (largestIn(stream) > largestIn(best) ? stream : best))
}

export function streamOf(player: Player, others: Player[], streams: Stream[], near: ReadonlySet<string>): Stream | null {
  const inner = new Set(streams.flatMap((stream) => stream.inner))
  const known = streams.filter((stream) => !inner.has(stream.address))
  const fitting = known.filter((stream) => fits(player, stream, near.has(stream.address) || !others.length))
  const close = fitting.filter(({ address }) => near.has(address))
  if (close.length) return oneFilm(close, known)
  const found = oneFilm(fitting, known)
  return found && !others.some((other) => fits(other, found)) ? found : null
}
