const ID = {
  segment: 0x18538067, info: 0x1549a966, tracks: 0x1654ae6b, cluster: 0x1f43b675, seekHead: 0x114d9b74, seek: 0x4dbb, seekId: 0x53ab, seekPosition: 0x53ac,
  timecodeScale: 0x2ad7b1, duration: 0x4489, muxingApp: 0x4d80, writingApp: 0x5741, trackEntry: 0xae, trackNumber: 0xd7, trackType: 0x83,
  timecode: 0xe7, simpleBlock: 0xa3, blockGroup: 0xa0, block: 0xa1, position: 0xa7, previousSize: 0xab,
  cues: 0x1c53bb6b, cuePoint: 0xbb, cueTime: 0xb3, cueTrackPositions: 0xb7, cueTrack: 0xf7, cueClusterPosition: 0xf1
} as const

const TOP_LEVEL: ReadonlySet<number> = new Set([ID.segment, ID.info, ID.tracks, ID.cluster, ID.seekHead, ID.cues])
const VIDEO_TRACK = 1
const KEYFRAME = 0x80
const CLUSTER_HEADER = 12
const LONGEST_FRAME_MS = 100

interface Element {
  id: number
  start: number
  dataStart: number
  end: number
}

interface Cluster {
  timecode: number
  chunks: Uint8Array[]
  size: number
  hasCue: boolean
}

export interface FinishedRecording {
  bytes: Uint8Array<ArrayBuffer>
  durationMs: number
}

export function finishWebm(recording: Uint8Array): FinishedRecording {
  const top = childrenOf(recording, 0, recording.length)
  const segment = top.find(({ id }) => id === ID.segment)
  if (!segment) throw new Error('This recording is empty.')
  const parts = childrenOf(recording, segment.dataStart, segment.end)
  const tracks = parts.find(({ id }) => id === ID.tracks)
  if (!tracks) throw new Error('This recording is empty.')
  const cueTrack = trackForCues(recording, tracks)
  const lastBlocks = new Map<number, { time: number; step: number }>()
  const clusters = parts.filter(({ id }) => id === ID.cluster).map((cluster) => readCluster(recording, cluster, cueTrack, lastBlocks))
  const durationMs = Math.max(0, ...[...lastBlocks.values()].map(({ time, step }) => time + step))

  const info = master(ID.info, [
    unsigned(ID.timecodeScale, 1_000_000), float(ID.duration, durationMs), text(ID.muxingApp, 'Crumbs'), text(ID.writingApp, 'Crumbs')
  ])
  const trackBytes = recording.subarray(tracks.start, tracks.end)
  const cued = clusters.filter(({ hasCue }) => hasCue)
  const seekSize = seekHead(0, 0, 0).length
  const cuesSize = cues(cued.map(({ timecode }) => ({ timecode, position: 0 })), cueTrack).length
  const infoAt = seekSize
  const tracksAt = infoAt + info.length
  const cuesAt = tracksAt + trackBytes.length
  let at = cuesAt + cuesSize
  const positions = new Map<Cluster, number>()
  for (const cluster of clusters) {
    positions.set(cluster, at)
    at += CLUSTER_HEADER + cluster.size
  }
  const cueBytes = cues(cued.map((cluster) => ({ timecode: cluster.timecode, position: positions.get(cluster)! })), cueTrack)
  const chunks = [
    recording.subarray(0, segment.start), idBytes(ID.segment), sizeBytes(at), seekHead(infoAt, tracksAt, cuesAt), info, trackBytes, cueBytes,
    ...clusters.flatMap((cluster) => [idBytes(ID.cluster), sizeBytes(cluster.size), ...cluster.chunks])
  ]
  return { bytes: concat(chunks), durationMs }
}

function readCluster(source: Uint8Array, cluster: Element, cueTrack: number, lastBlocks: Map<number, { time: number; step: number }>): Cluster {
  const children = childrenOf(source, cluster.dataStart, cluster.end)
  const timecodeElement = children.find(({ id }) => id === ID.timecode)
  const timecode = timecodeElement ? readUnsigned(source, timecodeElement) : 0
  let hasCue = false
  const kept = children.filter(({ id }) => id !== ID.position && id !== ID.previousSize)
  for (const child of kept) {
    const block = child.id === ID.simpleBlock ? child : child.id === ID.blockGroup ? childrenOf(source, child.dataStart, child.end).find(({ id }) => id === ID.block) : null
    if (!block) continue
    const track = readVarint(source, block.dataStart)
    const at = block.dataStart + track.length
    const time = timecode + (((source[at] << 8) | source[at + 1]) << 16 >> 16)
    const last = lastBlocks.get(track.value)
    const since = last ? time - last.time : 0
    lastBlocks.set(track.value, { time, step: since > 0 && since <= LONGEST_FRAME_MS ? since : last?.step ?? 0 })
    if (track.value === cueTrack && child.id === ID.simpleBlock && source[at + 2] & KEYFRAME) hasCue = true
  }
  const chunks = kept.map(({ start, end }) => source.subarray(start, end))
  return { timecode, chunks, size: chunks.reduce((sum, { length }) => sum + length, 0), hasCue }
}

function trackForCues(source: Uint8Array, tracks: Element): number {
  const entries = childrenOf(source, tracks.dataStart, tracks.end).filter(({ id }) => id === ID.trackEntry).map((entry) => {
    const details = childrenOf(source, entry.dataStart, entry.end)
    const valueOf = (wanted: number) => {
      const found = details.find(({ id }) => id === wanted)
      return found ? readUnsigned(source, found) : 0
    }
    return { number: valueOf(ID.trackNumber), type: valueOf(ID.trackType) }
  })
  return (entries.find(({ type }) => type === VIDEO_TRACK) ?? entries[0])?.number ?? 1
}

function childrenOf(source: Uint8Array, from: number, to: number): Element[] {
  const found: Element[] = []
  let at = from
  while (at < to) {
    const element = readElement(source, at, to)
    if (!element) break
    found.push(element)
    at = element.end
  }
  return found
}

function readElement(source: Uint8Array, start: number, limit: number): Element | null {
  const idLength = Math.clz32(source[start]) - 23
  if (idLength < 1 || idLength > 4 || start + idLength >= limit) return null
  let id = 0
  for (let index = 0; index < idLength; index++) id = id * 256 + source[start + index]
  const size = readVarint(source, start + idLength)
  const dataStart = start + idLength + size.length
  if (!size.isUnknown) return dataStart + size.value <= limit ? { id, start, dataStart, end: dataStart + size.value } : null
  if (id === ID.segment) return { id, start, dataStart, end: limit }
  let end = dataStart
  while (end < limit) {
    const child = readElement(source, end, limit)
    if (!child || TOP_LEVEL.has(child.id)) break
    end = child.end
  }
  return { id, start, dataStart, end }
}

function readVarint(source: Uint8Array, at: number): { value: number; length: number; isUnknown: boolean } {
  const length = Math.clz32(source[at]) - 23
  let value = source[at] & (0xff >> length)
  let isUnknown = value === 0xff >> length
  for (let index = 1; index < length; index++) {
    value = value * 256 + source[at + index]
    isUnknown &&= source[at + index] === 0xff
  }
  return { value, length, isUnknown }
}

function readUnsigned(source: Uint8Array, { dataStart, end }: Element): number {
  let value = 0
  for (let at = dataStart; at < end; at++) value = value * 256 + source[at]
  return value
}

function idBytes(id: number): Uint8Array {
  const bytes: number[] = []
  for (let left = id; left > 0; left = Math.floor(left / 256)) bytes.unshift(left % 256)
  return Uint8Array.from(bytes)
}

function eightBytes(value: number): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value))
  return bytes
}

function sizeBytes(size: number): Uint8Array {
  const bytes = eightBytes(size)
  bytes[0] = 1
  return bytes
}

const element = (id: number, data: Uint8Array) => concat([idBytes(id), sizeBytes(data.length), data])
const master = (id: number, children: Uint8Array[]) => element(id, concat(children))
const unsigned = (id: number, value: number) => element(id, eightBytes(value))
const text = (id: number, value: string) => element(id, new TextEncoder().encode(value))

function float(id: number, value: number): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, value)
  return element(id, bytes)
}

function seekHead(infoAt: number, tracksAt: number, cuesAt: number): Uint8Array {
  const targets = [[ID.info, infoAt], [ID.tracks, tracksAt], [ID.cues, cuesAt]] as const
  return master(ID.seekHead, targets.map(([id, position]) => master(ID.seek, [element(ID.seekId, idBytes(id)), unsigned(ID.seekPosition, position)])))
}

function cues(points: { timecode: number; position: number }[], track: number): Uint8Array {
  return master(ID.cues, points.map(({ timecode, position }) => master(ID.cuePoint, [
    unsigned(ID.cueTime, timecode),
    master(ID.cueTrackPositions, [unsigned(ID.cueTrack, track), unsigned(ID.cueClusterPosition, position)])
  ])))
}

function concat(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(chunks.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const chunk of chunks) {
    result.set(chunk, at)
    at += chunk.length
  }
  return result
}
