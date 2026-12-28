import type { Stream } from './lists'

export interface Player {
  duration: number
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

function fits(player: Player, stream: Stream, isNear = false): boolean {
  if (Number.isNaN(player.duration)) return isNear
  if (stream.isLive || !Number.isFinite(player.duration)) return stream.isLive && !Number.isFinite(player.duration)
  return isSameLength(player.duration, stream.duration) && (!stream.sizes.length || stream.sizes.some((size) => isSameShape(player, size)))
}

export function streamOf(player: Player, others: Player[], streams: Stream[], near: ReadonlySet<string>): Stream | null {
  const inner = new Set(streams.flatMap((stream) => stream.inner))
  const fitting = streams.filter((stream) => !inner.has(stream.address) && fits(player, stream, near.has(stream.address)))
  const close = fitting.filter(({ address }) => near.has(address))
  if (close.length === 1) return close[0]
  if (close.length || fitting.length !== 1 || others.some((other) => fits(other, fitting[0]))) return null
  return fitting[0]
}
