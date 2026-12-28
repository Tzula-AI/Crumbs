import { readDash, type DashList } from './dash'
import { readText } from './fetching'

export interface Stream {
  address: string
  duration: number
  isLive: boolean
  isProtected: boolean
  sizes: { width: number; height: number }[]
  inner: string[]
  dash: DashList | null
}

const PROTECTED_KEY = /^#EXT-X-(?:SESSION-)?KEY:(?=.*(?:METHOD=SAMPLE-AES|KEYFORMAT="(?!identity")))/m

export const isStreamList = (address: string) => /^https?:[^?#]*\.(m3u8|mpd)(?:[?#]|$)/i.test(address)

interface HlsVariant {
  address: string
  width: number
  height: number
}

export function readHls(text: string, address: string): { variants: HlsVariant[]; inner: string[]; duration: number; isLive: boolean; isProtected: boolean } {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
  const variants: HlsVariant[] = []
  const inner: string[] = []
  let duration = 0
  lines.forEach((line, index) => {
    if (line.startsWith('#EXTINF:')) duration += Number.parseFloat(line.slice(8)) || 0
    const uri = line.startsWith('#EXT-X-MEDIA:') ? /URI="([^"]+)"/.exec(line)?.[1] : undefined
    if (uri) inner.push(new URL(uri, address).href)
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return
    const next = lines.slice(index + 1).find((other) => other && !other.startsWith('#'))
    if (!next) return
    const [, width = 0, height = 0] = /RESOLUTION=(\d+)x(\d+)/.exec(line) ?? []
    variants.push({ address: new URL(next, address).href, width: Number(width), height: Number(height) })
  })
  return { variants, inner: [...inner, ...variants.map((variant) => variant.address)], duration, isLive: !variants.length && !lines.includes('#EXT-X-ENDLIST'), isProtected: PROTECTED_KEY.test(text) }
}

export async function readStream(wanted: string, signal: AbortSignal): Promise<Stream | null> {
  const found = await readText(wanted, signal).catch(() => null)
  if (!found) return null
  const { text, address } = found
  if (!text.trimStart().startsWith('#EXTM3U')) {
    const dash = readDash(text, address)
    return dash && { address, dash, inner: [], duration: dash.duration, isLive: dash.isLive, isProtected: dash.isProtected, sizes: dash.tracks.filter(({ width }) => width > 0) }
  }
  const list = readHls(text, address)
  if (!list.variants.length) return { address, dash: null, ...list, sizes: [] }
  const largest = list.variants.reduce((best, variant) => (variant.width * variant.height > best.width * best.height ? variant : best))
  const chosen = await readText(largest.address, signal).catch(() => null)
  if (!chosen) return null
  const { duration, isLive, isProtected } = readHls(chosen.text, chosen.address)
  return { address, dash: null, inner: list.inner, duration, isLive, isProtected: isProtected || list.isProtected, sizes: list.variants.filter(({ width }) => width > 0) }
}
