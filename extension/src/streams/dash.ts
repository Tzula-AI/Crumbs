import type { Piece } from './fetching'
import { childOf, childrenOf, readXml, type XmlNode } from './xml'

export interface DashPart {
  pieces: Piece[]
  shift: number
}

export interface DashTrack {
  kind: 'video' | 'sound'
  codecs: string
  width: number
  height: number
  bandwidth: number
  parts: DashPart[]
}

export interface DashList {
  isLive: boolean
  isProtected: boolean
  duration: number
  tracks: DashTrack[]
}

interface Place {
  base: string
  start: number
  duration: number
}

const MOST_PIECES = 50_000

export function secondsOf(time = ''): number {
  const [, days, hours, minutes, seconds] = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(time) ?? []
  return Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0)
}

const numberOf = (node: XmlNode | undefined, name: string, otherwise: number) => {
  const value = Number(node?.attributes[name] ?? otherwise)
  return Number.isFinite(value) ? value : otherwise
}
const baseOf = (node: XmlNode, above: string) => new URL(childOf(node, 'BaseURL')?.text ?? '', above).href

function rangeOf(text: string | undefined): Piece['range'] {
  const [, from, to] = /^(\d+)-(\d+)$/.exec(text ?? '') ?? []
  return from ? { from: Number(from), to: Number(to) } : undefined
}

function inherited(name: string, levels: XmlNode[]): XmlNode | undefined {
  const found = levels.flatMap((level) => childrenOf(level, name))
  if (!found.length) return undefined
  const children = ['SegmentTimeline', 'Initialization', 'SegmentURL'].flatMap((child) => childrenOf(found.findLast((node) => childOf(node, child)), child))
  return { name, text: '', attributes: Object.assign({}, ...found.map(({ attributes }) => attributes)) as Record<string, string>, children }
}

function filled(pattern: string, values: Record<string, string | number>): string {
  return pattern.replace(/\$(\w*)(?:%0(\d+)d)?\$/g, (whole, name: string, width: string) => (name === '' ? '$' : name in values ? String(values[name]).padStart(Number(width ?? 0), '0') : whole))
}

function timesOf(timeline: XmlNode, end: number): number[] {
  const times: number[] = []
  const rows = childrenOf(timeline, 'S')
  let time = 0
  rows.forEach((row, index) => {
    time = numberOf(row, 't', time)
    const length = numberOf(row, 'd', 0)
    if (length <= 0) return
    const repeats = numberOf(row, 'r', 0)
    const until = rows[index + 1]?.attributes.t ? numberOf(rows[index + 1], 't', end) : end
    const count = repeats < 0 ? Math.ceil((until - time) / length) : repeats + 1
    for (let turn = 0; turn < count && times.length < MOST_PIECES; turn++, time += length) times.push(time)
  })
  return times
}

function piecesOf(levels: XmlNode[], { base, duration }: Place): Omit<DashPart, 'shift'> & { offset: number } | null {
  const representation = levels.at(-1)!
  const template = inherited('SegmentTemplate', levels)
  const list = inherited('SegmentList', levels)
  const source = template ?? list ?? inherited('SegmentBase', levels)
  const scale = numberOf(source, 'timescale', 1) || 1
  const offset = numberOf(source, 'presentationTimeOffset', 0)
  const at = (address: string) => new URL(address, base).href
  if (template) {
    const own = { RepresentationID: representation.attributes.id ?? '', Bandwidth: representation.attributes.bandwidth ?? '' }
    const { media, initialization } = template.attributes
    if (!media) return null
    const timeline = childOf(template, 'SegmentTimeline')
    const length = numberOf(template, 'duration', 0)
    const first = numberOf(template, 'startNumber', 1)
    const last = numberOf(template, 'endNumber', Infinity)
    const count = Math.min(MOST_PIECES, last - first + 1, length ? Math.ceil(duration * scale / length - 0.001) : 0)
    const times = timeline ? timesOf(timeline, duration * scale + offset) : Array.from({ length: Math.max(0, count) }, (_, index) => index * length + offset)
    const pieces = times.map((time, index): Piece => ({ address: at(filled(media, { ...own, Time: time, Number: first + index })) }))
    return pieces.length ? { offset: offset / scale, pieces: [...(initialization ? [{ address: at(filled(initialization, own)) }] : []), ...pieces] } : null
  }
  if (list) {
    const start = childOf(list, 'Initialization')
    const pieces = childrenOf(list, 'SegmentURL').map(({ attributes: { media = '', mediaRange } }): Piece => ({ address: at(media), range: rangeOf(mediaRange) }))
    return pieces.length ? { offset: offset / scale, pieces: [...(start ? [{ address: at(start.attributes.sourceURL ?? ''), range: rangeOf(start.attributes.range) }] : []), ...pieces] } : null
  }
  return { offset: offset / scale, pieces: [{ address: base }] }
}

function tracksIn(period: XmlNode, place: Place): DashTrack[] {
  return childrenOf(period, 'AdaptationSet').flatMap((set) => childrenOf(set, 'Representation').flatMap((representation): DashTrack[] => {
    const levels = [period, set, representation]
    const facts = { ...set.attributes, ...representation.attributes }
    const kind = /^video\//.test(facts.mimeType ?? '') || facts.contentType === 'video' ? 'video' : /^audio\//.test(facts.mimeType ?? '') || facts.contentType === 'audio' ? 'sound' : null
    const isTrick = childrenOf(set, 'EssentialProperty').some(({ attributes }) => /trickmode/.test(attributes.schemeIdUri ?? ''))
    if (!kind || isTrick) return []
    const found = piecesOf(levels, { ...place, base: baseOf(representation, baseOf(set, place.base)) })
    if (!found) return []
    return [{ kind, codecs: facts.codecs ?? '', width: Number(facts.width ?? 0), height: Number(facts.height ?? 0), bandwidth: Number(facts.bandwidth ?? 0), parts: [{ pieces: found.pieces, shift: place.start - found.offset }] }]
  }))
}

export function readDash(source: string, address: string): DashList | null {
  const list = childOf(readXml(source), 'MPD')
  if (!list) return null
  const base = baseOf(list, address)
  const whole = secondsOf(list.attributes.mediaPresentationDuration)
  const periods = childrenOf(list, 'Period')
  let start = 0
  const placed = periods.map((period, index) => {
    start = period.attributes.start ? secondsOf(period.attributes.start) : start
    const next = periods[index + 1]?.attributes.start
    const duration = secondsOf(period.attributes.duration) || (next ? secondsOf(next) : whole) - start
    const tracks = tracksIn(period, { base: baseOf(period, base), start, duration })
    start += duration
    return tracks
  })
  const [first = [], ...later] = placed
  const tracks = first.flatMap((track): DashTrack[] => {
    const rest = later.map((others) => others.find((other) => other.kind === track.kind && other.codecs === track.codecs && other.width === track.width && other.height === track.height && other.bandwidth === track.bandwidth))
    return rest.every((other) => other) ? [{ ...track, parts: [...track.parts, ...rest.flatMap((other) => other!.parts)] }] : []
  })
  return { isLive: list.attributes.type === 'dynamic', isProtected: /<(?:\w+:)?ContentProtection\b/.test(source), duration: whole || start, tracks }
}
