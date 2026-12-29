import { joined, lettersOf, placeOf, unreadableSound, viewOf, type RemoteFile } from './bytes'

interface Box {
  name: string
  from: number
  to: number
}

const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl'])
const largestIndex = 64 * 1024 * 1024
const mostTopBoxes = 200
const adtsRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
const decoderConfigTag = 4
const decoderSpecificTag = 5
const lowComplexity = 2

export async function mp4Slice(file: RemoteFile, from: number, seconds: number): Promise<{ head: Uint8Array; body: Uint8Array } | { head: Uint8Array; bodyFrom: number } | null> {
  let head: Uint8Array = new Uint8Array(0)
  for (let at = 0, count = 0; at < file.size && count < mostTopBoxes; count++) {
    const start = await file.read(at, at + 16)
    if (start.length < 8) break
    const { name, to } = boxAt(start, 0, file.size - at)
    if (name === 'moof' && head.length) return { head, bodyFrom: at }
    if (name === 'ftyp' || name === 'moov') {
      if (to > largestIndex) break
      const box = await file.read(at, at + to)
      if (name === 'moov' && placeOf(lettersOf('soun'), box) < 0) return null
      const samples = name === 'moov' && soundSamples(box, from, seconds)
      if (samples) return { head: new Uint8Array(0), body: await adtsStream(file, samples) }
      head = joined(head, box)
    }
    at += to
  }
  throw new Error(unreadableSound)
}

function boxAt(bytes: Uint8Array, at: number, end: number): Box {
  const view = viewOf(bytes)
  const short = view.getUint32(at)
  const size = short === 1 ? Number(view.getBigUint64(at + 8)) : short || end - at
  if (size < 8) throw new Error(unreadableSound)
  return { name: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), from: at + (short === 1 ? 16 : 8), to: at + size }
}

function boxesIn(bytes: Uint8Array, from: number, to: number): Box[] {
  const found: Box[] = []
  for (let at = from; at + 8 <= to; ) {
    const box = boxAt(bytes, at, to)
    found.push(box, ...(containers.has(box.name) ? boxesIn(bytes, box.from, Math.min(box.to, to)) : []))
    at = box.to
  }
  return found
}

interface SoundSamples {
  places: { at: number; size: number }[]
  config: { profile: number; rate: number; channels: number }
}

function soundSamples(moov: Uint8Array, from: number, seconds: number): SoundSamples | null {
  const view = viewOf(moov)
  const tracks = boxesIn(moov, 0, moov.length).filter(({ name }) => name === 'trak')
  for (const track of tracks) {
    const boxes = new Map(boxesIn(moov, track.from, track.to).map((box) => [box.name, box.from]))
    const type = boxes.get('hdlr')
    if (type === undefined || String.fromCharCode(...moov.subarray(type + 8, type + 12)) !== 'soun') continue
    const [stsd, stts, stsc, stsz, mdhd] = ['stsd', 'stts', 'stsc', 'stsz', 'mdhd'].map((name) => boxes.get(name))
    const chunks = boxes.get('stco') ?? boxes.get('co64')
    if (stsd === undefined || stts === undefined || stsc === undefined || stsz === undefined || mdhd === undefined || chunks === undefined) return null
    const count = view.getUint32(stsz + 8)
    if (!count) return null
    const ticksPerSecond = view.getUint32(mdhd + (moov[mdhd] === 1 ? 20 : 12))
    const ticksPerSample = view.getUint32(stts + 12)
    const first = Math.min(count - 1, Math.floor((from * ticksPerSecond) / ticksPerSample))
    const last = Math.min(count, first + Math.ceil((seconds * ticksPerSecond) / ticksPerSample))
    const config = aacConfig(moov, stsd)
    if (!config) throw new Error(unreadableSound)
    return { places: placesOf(view, { stsc, stsz, chunks, isWide: boxes.has('co64') }, first, last), config }
  }
  return null
}

function placesOf(view: DataView, { stsc, stsz, chunks, isWide }: { stsc: number; stsz: number; chunks: number; isWide: boolean }, first: number, last: number) {
  const sameSize = view.getUint32(stsz + 4)
  const sizeOf = (sample: number) => sameSize || view.getUint32(stsz + 12 + sample * 4)
  const places: { at: number; size: number }[] = []
  const runs = view.getUint32(stsc + 4)
  const chunkCount = view.getUint32(chunks + 4)
  let run = 0
  let sample = 0
  for (let chunk = 0; chunk < chunkCount && sample < last; chunk++) {
    while (run + 1 < runs && view.getUint32(stsc + 8 + (run + 1) * 12) <= chunk + 1) run++
    const end = sample + view.getUint32(stsc + 8 + run * 12 + 4)
    if (end > first) {
      let at = isWide ? Number(view.getBigUint64(chunks + 8 + chunk * 8)) : view.getUint32(chunks + 8 + chunk * 4)
      for (; sample < Math.min(end, last); sample++) {
        const size = sizeOf(sample)
        if (sample >= first) places.push({ at, size })
        at += size
      }
    }
    sample = end
  }
  return places
}

function aacConfig(moov: Uint8Array, stsd: number): SoundSamples['config'] | null {
  const esds = placeOf(lettersOf('esds'), moov, stsd)
  if (esds < 0) return null
  const end = Math.min(moov.length, esds + 200)
  for (let at = esds + 8; at < end; ) {
    const tag = moov[at++]
    let length = 0
    let more = true
    while (more && at < end) {
      length = length * 128 + (moov[at] & 127)
      more = moov[at++] > 127
    }
    if (tag === decoderSpecificTag) {
      const profile = moov[at] >> 3
      const rate = ((moov[at] & 7) << 1) | (moov[at + 1] >> 7)
      const isExtended = profile === 5 || profile === 29
      const channels = (moov[at + 1] >> 3) & 15
      return rate < adtsRates.length && channels > 0 && channels < 8 ? { profile: isExtended ? lowComplexity : profile, rate, channels } : null
    }
    at += tag === decoderConfigTag ? 13 : 3
  }
  return null
}

async function adtsStream(file: RemoteFile, { places, config }: SoundSamples): Promise<Uint8Array> {
  const pieces: Uint8Array[] = []
  for (let start = 0; start < places.length; ) {
    let next = start + 1
    while (next < places.length && places[next].at === places[next - 1].at + places[next - 1].size) next++
    const base = places[start].at
    const last = places[next - 1]
    const bytes = await file.read(base, last.at + last.size)
    for (const { at, size } of places.slice(start, next)) pieces.push(adtsHeader(size, config), bytes.subarray(at - base, at - base + size))
    start = next
  }
  return joined(...pieces)
}

function adtsHeader(size: number, { profile, rate, channels }: SoundSamples['config']): Uint8Array {
  const whole = size + 7
  return Uint8Array.of(0xff, 0xf1, ((profile - 1) << 6) | (rate << 2) | (channels >> 2), ((channels & 3) << 6) | (whole >> 11), (whole >> 3) & 255, ((whole & 7) << 5) | 31, 0xfc)
}
