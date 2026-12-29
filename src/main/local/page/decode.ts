import { joined, lettersOf, placeOf, RemoteFile, unreadableSound, viewOf } from './bytes'
import { mp4Slice } from './mp4'

interface Slice {
  bytes: Uint8Array<ArrayBuffer>
  skip: number
}

const wholeSeconds = 90
const wholeBytes = 64 * 1024 * 1024
const largestHead = 4 * 1024 * 1024
const largestSlice = 192 * 1024 * 1024
const marginSeconds = 5
const clusterMark = [0x1f, 0x43, 0xb6, 0x75]
const streamInfoBytes = 42
const matroska = '\x1a\x45\xdf\xa3'
const soundCodec = lettersOf('A_')
const soundHandler = lettersOf('soun')
const mute: Slice = { bytes: new Uint8Array(0), skip: 0 }
const has = (letters: readonly number[], bytes: Uint8Array) => placeOf(letters, bytes) >= 0

export async function sliceOf(address: string, from: number, seconds: number, total: number): Promise<Slice> {
  const file = await RemoteFile.open(address)
  const start = await file.read(0, 16)
  const starts = (letters: string, at = 0) => placeOf(lettersOf(letters), start.subarray(0, at + letters.length), at) === at
  if (total <= wholeSeconds && file.size <= wholeBytes) {
    const bytes = await file.read(0, file.size)
    const isMute = (starts('ftyp', 4) && !has(soundHandler, bytes)) || (starts(matroska) && !has(soundCodec, bytes.subarray(0, placeOf(clusterMark, bytes))))
    return isMute ? mute : { bytes, skip: from }
  }
  if (starts('RIFF') || starts('RF64')) return wavSlice(file, from, seconds)
  if (starts('ftyp', 4)) {
    const found = await mp4Slice(file, from, seconds)
    if (!found) return mute
    if ('body' in found) return { bytes: joined(found.head, found.body), skip: 0 }
    return markedSlice(file, found.head, found.bodyFrom, lettersOf('moof'), 4, { from, seconds, total })
  }
  const share = { from, seconds, total }
  if (starts(matroska)) {
    const head = await file.read(0, largestHead)
    const cluster = placeOf(clusterMark, head)
    if (cluster < 0) throw new Error(unreadableSound)
    if (!has(soundCodec, head.subarray(0, cluster))) return mute
    return markedSlice(file, head.slice(0, cluster), cluster, clusterMark, 0, share)
  }
  if (starts('OggS')) {
    const head = await file.read(0, largestHead)
    const end = endOfOggHead(head)
    return markedSlice(file, head.slice(0, end), end, lettersOf('OggS'), 0, share)
  }
  if (starts('fLaC')) return flacSlice(file, share)
  const tagged = starts('ID3') ? 10 + start.subarray(6, 10).reduce((sum, value) => sum * 128 + value, 0) : 0
  return { bytes: await proportional(file, tagged, share), skip: 0 }
}

interface Share {
  from: number
  seconds: number
  total: number
}

function proportional(file: RemoteFile, bodyFrom: number, { from, seconds, total }: Share): Promise<Uint8Array<ArrayBuffer>> {
  const perSecond = (file.size - bodyFrom) / total
  const start = bodyFrom + from * perSecond
  return file.read(start, start + Math.min(largestSlice, (seconds + marginSeconds) * perSecond))
}

async function markedSlice(file: RemoteFile, head: Uint8Array, bodyFrom: number, mark: readonly number[], before: number, share: Share): Promise<Slice> {
  const perSecond = (file.size - bodyFrom) / share.total
  let start = Math.max(bodyFrom, bodyFrom + share.from * perSecond)
  for (; start < file.size; start += largestHead) {
    const place = placeOf(mark, await file.read(start, start + largestHead + mark.length), start === bodyFrom ? 0 : before)
    if (place < 0) continue
    const first = start + place - before
    const body = await file.read(first, first + Math.min(largestSlice, (share.seconds + marginSeconds) * perSecond))
    return { bytes: joined(head, before ? wholeUnits(body, mark, before) : body), skip: 0 }
  }
  return mute
}

function wholeUnits(body: Uint8Array, mark: readonly number[], before: number): Uint8Array {
  let last = before
  for (let at = last; at >= 0; at = placeOf(mark, body, at + 1)) last = at
  return last > before ? body.subarray(0, last - before) : body
}

function endOfOggHead(bytes: Uint8Array): number {
  const view = viewOf(bytes)
  let at = 0
  while (at + 27 < bytes.length && placeOf(lettersOf('OggS'), bytes.subarray(at, at + 4)) === 0 && view.getBigInt64(at + 6, true) <= 0n) {
    const segments = bytes.subarray(at + 27, at + 27 + bytes[at + 26])
    at += 27 + segments.length + segments.reduce((sum, value) => sum + value, 0)
  }
  if (!at || at >= bytes.length) throw new Error(unreadableSound)
  return at
}

async function flacSlice(file: RemoteFile, share: Share): Promise<Slice> {
  const head = await file.read(0, streamInfoBytes)
  const view = viewOf(head)
  const body = await proportional(file, streamInfoBytes, share)
  const start = Math.max(0, body.findIndex((_, at) => isFlacFrame(body, at)))
  head[4] |= 0x80
  const samples = Math.round((share.seconds + marginSeconds) * (view.getUint32(18) >>> 12))
  head[21] &= 0xf0
  view.setUint32(22, samples)
  return { bytes: joined(head, body.slice(start)), skip: 0 }
}

function isFlacFrame(bytes: Uint8Array, at: number): boolean {
  if (bytes[at] !== 0xff || (bytes[at + 1] & 0xfe) !== 0xf8) return false
  const block = bytes[at + 2] >> 4
  const rate = bytes[at + 2] & 15
  const numberBytes = Math.max(1, Math.clz32(~bytes[at + 4] << 24))
  const end = at + 4 + numberBytes + (block === 6 ? 1 : block === 7 ? 2 : 0) + (rate === 12 ? 1 : rate > 12 ? 2 : 0)
  return block > 0 && rate < 15 && end < bytes.length && checksum(bytes.subarray(at, end)) === bytes[end]
}

function checksum(bytes: Uint8Array): number {
  let sum = 0
  for (const byte of bytes) {
    sum ^= byte
    for (let bit = 0; bit < 8; bit++) sum = ((sum << 1) ^ (sum & 128 ? 7 : 0)) & 255
  }
  return sum
}

async function wavSlice(file: RemoteFile, from: number, seconds: number): Promise<Slice> {
  const head = await file.read(0, largestHead)
  const view = viewOf(head)
  const format = placeOf(lettersOf('fmt '), head) + 8
  const data = placeOf(lettersOf('data'), head, format) + 8
  if (format < 8 || data < 8) throw new Error(unreadableSound)
  const bytesPerSecond = view.getUint32(format + 8, true)
  const block = view.getUint16(format + 12, true)
  if (!block || !bytesPerSecond) throw new Error(unreadableSound)
  const start = data + Math.floor((from * bytesPerSecond) / block) * block
  const body = await file.read(start, start + Math.min(largestSlice, seconds * bytesPerSecond))
  const formatBytes = head.slice(format - 8, format + view.getUint32(format - 4, true))
  const lengths = new Uint8Array(8)
  viewOf(lengths).setUint32(0, 4 + formatBytes.length + 8 + body.length, true)
  viewOf(lengths).setUint32(4, body.length, true)
  const [riff, wave, mark] = ['RIFF', 'WAVE', 'data'].map((letters) => Uint8Array.from(lettersOf(letters)))
  return { bytes: joined(riff, lengths.subarray(0, 4), wave, formatBytes, mark, lengths.subarray(4), body), skip: 0 }
}

export async function samplesOf({ bytes, skip }: Slice, seconds: number, rate: number): Promise<Float32Array> {
  if (!bytes.length) return new Float32Array(0)
  const sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice().buffer).catch(() => {
    throw new Error(unreadableSound)
  })
  const first = Math.min(sound.length, Math.round(skip * rate))
  const mixed = new Float32Array(Math.min(sound.length - first, Math.round(seconds * rate)))
  for (let channel = 0; channel < sound.numberOfChannels; channel++) {
    const samples = sound.getChannelData(channel)
    for (let at = 0; at < mixed.length; at++) mixed[at] += samples[first + at] / sound.numberOfChannels
  }
  return mixed
}
