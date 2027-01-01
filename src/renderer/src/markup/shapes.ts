import { colorsFor, type Mark, type MarkColor } from '@shared/marks'
import type { Point, Size } from '@shared/capture'
import type { Area } from '@shared/types'

export type Shape =
  | { path: string; fill?: string; stroke?: string; line?: number; opacity?: number }
  | { words: string; x: number; y: number; size: number; fill: string; halo?: string; isCentered?: boolean }
export type Corner = 'nw' | 'ne' | 'sw' | 'se'
export type HandleName = Corner | 'from' | 'to'
export type DrawnKind = 'arrow' | 'box' | 'pen' | 'highlight' | 'hide'
export interface MarkStyle { line: number; head: number; text: number; pin: number }
type TextMark = Extract<Mark, { kind: 'text' }>

export const inkOf: Record<MarkColor, string> = { red: '#e0342b', yellow: '#f7b500', blue: '#1a6ef0', black: '#1c1c1e' }
export const onInk: Record<MarkColor, string> = { red: '#ffffff', yellow: '#1c1c1e', blue: '#ffffff', black: '#ffffff' }
const COVER = '#000000'
export const LINE_HEIGHT = 1.25
const BASELINE = 0.989
const HEAD_ANGLE = 0.5
const HIGHLIGHT_OPACITY = 0.38
const SMALLEST_TEXT = 8

const between = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value))
const inside = ({ x, y }: Point, { width, height }: Size): Point => ({ x: between(x, 0, width), y: between(y, 0, height) })
const short = (value: number) => Math.round(value * 100) / 100
const at = ({ x, y }: Point) => `${short(x)} ${short(y)}`
export const fontOf = (size: number) => `600 ${size}px "Inter Variable", sans-serif`

export function styleFor({ width, height }: Size): MarkStyle {
  const side = Math.sqrt(width * Math.min(height, width * 2))
  const line = Math.round(between(side / 250, 2, 24) * 2) / 2
  return { line, head: line * 6, text: Math.round(line * 7), pin: Math.round(line * 4.2 + 1) }
}

export function numbersOf(marks: readonly Mark[]): Map<string, number> {
  return new Map(marks.filter(({ kind }) => kind === 'comment').map(({ id }, index) => [id, index + 1]))
}

export const inPaintOrder = (marks: readonly Mark[]): Mark[] => [...marks.filter(({ kind }) => kind === 'hide'), ...marks.filter(({ kind }) => kind !== 'hide')]

export function shapesOf(mark: Mark, number = 0): Shape[] {
  const ink = inkOf[mark.color]
  switch (mark.kind) {
    case 'arrow': return [{ path: arrowPath(mark.from, mark.to, mark.head), stroke: ink, line: mark.line }]
    case 'box': return [{ path: boxPath(mark.area, mark.line * 1.5), stroke: ink, line: mark.line }]
    case 'pen': return [{ path: penPath(mark.points), stroke: ink, line: mark.line }]
    case 'highlight': return [{ path: boxPath(mark.area, 0), fill: ink, opacity: HIGHLIGHT_OPACITY }]
    case 'hide': return [{ path: boxPath(mark.area, 0), fill: COVER }]
    case 'text': return mark.lines.map((words, index) => ({
      words, x: mark.at.x, y: mark.at.y + mark.size * (BASELINE + index * LINE_HEIGHT), size: mark.size, fill: ink, halo: onInk[mark.color]
    }))
    case 'comment': return [
      { path: circlePath(mark.at, mark.size), fill: onInk[mark.color] },
      { path: circlePath(mark.at, mark.size * 0.88), fill: ink },
      { words: String(number), x: mark.at.x, y: mark.at.y + mark.size * 0.4, size: mark.size * (number > 99 ? 0.8 : 1.1), fill: onInk[mark.color], isCentered: true }
    ]
  }
}

function arrowPath(from: Point, to: Point, head: number): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const reach = Math.min(head, Math.hypot(to.x - from.x, to.y - from.y))
  const side = (turn: number) => at({ x: to.x - reach * Math.cos(angle + turn), y: to.y - reach * Math.sin(angle + turn) })
  return `M${at(from)}L${at(to)}M${side(HEAD_ANGLE)}L${at(to)}L${side(-HEAD_ANGLE)}`
}

function boxPath({ x, y, width, height }: Area, corner: number): string {
  const r = Math.min(corner, width / 2, height / 2)
  const [right, bottom] = [x + width, y + height]
  if (!r) return `M${at({ x, y })}L${at({ x: right, y })}L${at({ x: right, y: bottom })}L${at({ x, y: bottom })}Z`
  const turn = (to: Point) => `A${short(r)} ${short(r)} 0 0 1 ${at(to)}`
  return `M${at({ x: x + r, y })}L${at({ x: right - r, y })}${turn({ x: right, y: y + r })}L${at({ x: right, y: bottom - r })}${turn({ x: right - r, y: bottom })}L${at({ x: x + r, y: bottom })}${turn({ x, y: bottom - r })}L${at({ x, y: y + r })}${turn({ x: x + r, y })}Z`
}

function penPath(points: readonly Point[]): string {
  const [first, ...rest] = points
  if (!rest.length) return `M${at(first)}L${at({ x: first.x + 0.01, y: first.y })}`
  const curves = rest.slice(0, -1).map((point, index) => `Q${at(point)} ${at({ x: (point.x + rest[index + 1].x) / 2, y: (point.y + rest[index + 1].y) / 2 })}`)
  return `M${at(first)}${curves.join('')}L${at(rest[rest.length - 1])}`
}

function circlePath({ x, y }: Point, r: number): string {
  const half = `A${short(r)} ${short(r)} 0 1 1`
  return `M${at({ x: x - r, y })}${half} ${at({ x: x + r, y })}${half} ${at({ x: x - r, y })}Z`
}

export function boundsOf(mark: Mark): Area {
  switch (mark.kind) {
    case 'arrow': return areaBetween(mark.from, mark.to)
    case 'box':
    case 'hide':
    case 'highlight': return mark.area
    case 'pen': {
      const xs = mark.points.map(({ x }) => x), ys = mark.points.map(({ y }) => y)
      return areaBetween({ x: xs.reduce((a, b) => Math.min(a, b)), y: ys.reduce((a, b) => Math.min(a, b)) }, { x: xs.reduce((a, b) => Math.max(a, b)), y: ys.reduce((a, b) => Math.max(a, b)) })
    }
    case 'text': return { ...mark.at, width: mark.width, height: mark.lines.length * mark.size * LINE_HEIGHT }
    case 'comment': return { ...mark.at, width: 0, height: 0 }
  }
}

function areaBetween(one: Point, other: Point): Area {
  return { x: Math.min(one.x, other.x), y: Math.min(one.y, other.y), width: Math.abs(one.x - other.x), height: Math.abs(one.y - other.y) }
}

export function handlesOf(mark: Mark): ({ name: HandleName } & Point)[] {
  if (mark.kind === 'comment') return []
  if (mark.kind === 'arrow') return [{ name: 'from', ...mark.from }, { name: 'to', ...mark.to }]
  const { x, y, width, height } = boundsOf(mark)
  const corners = [
    { name: 'nw', x, y }, { name: 'ne', x: x + width, y }, { name: 'sw', x, y: y + height }, { name: 'se', x: x + width, y: y + height }
  ] as const
  return mark.kind === 'text' ? [corners[3]] : [...corners]
}

export function moved(mark: Mark, dx: number, dy: number, picture: Size): Mark {
  const { x, y, width, height } = boundsOf(mark)
  const across = Math.max(-x, Math.min(dx, Math.max(-x, picture.width - x - width)))
  const down = Math.max(-y, Math.min(dy, Math.max(-y, picture.height - y - height)))
  const shifted = <T extends Point>(point: T): T => ({ ...point, ...inside({ x: point.x + across, y: point.y + down }, picture) })
  switch (mark.kind) {
    case 'arrow': return { ...mark, from: shifted(mark.from), to: shifted(mark.to) }
    case 'box':
    case 'highlight': return { ...mark, area: shifted(mark.area) }
    case 'hide': return { ...mark, area: { ...mark.area, x: Math.round(x + across), y: Math.round(y + down) } }
    case 'pen': return { ...mark, points: mark.points.map(shifted) }
    case 'text':
    case 'comment': return { ...mark, at: shifted(mark.at) }
  }
}

function wholePixels({ x, y, width, height }: Area, picture: Size): Area {
  const [left, top] = [Math.min(Math.floor(x), picture.width - 1), Math.min(Math.floor(y), picture.height - 1)]
  return { x: left, y: top, width: Math.max(1, Math.ceil(x + width) - left), height: Math.max(1, Math.ceil(y + height) - top) }
}

function squareTo(from: Point, to: Point, picture: Size): Point {
  const [right, below] = [to.x >= from.x, to.y >= from.y]
  const room = Math.min(right ? picture.width - from.x : from.x, below ? picture.height - from.y : from.y)
  const side = Math.min(room, Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)))
  return { x: from.x + (right ? side : -side), y: from.y + (below ? side : -side) }
}

function straightTo(from: Point, to: Point, picture: Size): Point {
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4)
  const [x, y] = [short(Math.cos(angle)), short(Math.sin(angle))].map(Math.sign)
  const room = (step: number, start: number, most: number) => (step > 0 ? most - start : step < 0 ? start : Infinity)
  const reach = x && y ? (Math.abs(to.x - from.x) + Math.abs(to.y - from.y)) / 2 : Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))
  const length = Math.min(reach, room(x, from.x, picture.width), room(y, from.y, picture.height))
  return { x: from.x + x * length, y: from.y + y * length }
}

export function resized(mark: Mark, handle: HandleName, pointer: Point, isEven: boolean, picture: Size): Mark {
  const to = inside(pointer, picture)
  if (mark.kind === 'comment') return mark
  if (mark.kind === 'arrow') {
    const end = isEven ? straightTo(handle === 'to' ? mark.from : mark.to, to, picture) : to
    return handle === 'to' ? { ...mark, to: end } : { ...mark, from: end }
  }
  const before = boundsOf(mark)
  if (mark.kind === 'text') return resizedText(mark, Math.max((to.x - before.x) / before.width, (to.y - before.y) / before.height), picture)
  const fixed = { x: before.x + (handle.endsWith('w') ? before.width : 0), y: before.y + (handle.startsWith('n') ? before.height : 0) }
  const area = areaBetween(fixed, isEven ? squareTo(fixed, to, picture) : to)
  if (mark.kind === 'hide') return { ...mark, area: wholePixels(area, picture) }
  if (mark.kind !== 'pen') return { ...mark, area }
  const across = (x: number) => area.x + (before.width ? ((x - before.x) / before.width) * area.width : 0)
  const down = (y: number) => area.y + (before.height ? ((y - before.y) / before.height) * area.height : 0)
  return { ...mark, points: mark.points.map(({ x, y }) => inside({ x: across(x), y: down(y) }, picture)) }
}

function resizedText(mark: TextMark, factor: number, picture: Size): TextMark {
  const size = between(mark.size * factor, SMALLEST_TEXT, Math.max(SMALLEST_TEXT, picture.height / mark.lines.length / LINE_HEIGHT))
  return { ...mark, size, width: mark.width * (size / mark.size) }
}

export function drawnMark(kind: DrawnKind, id: string, color: MarkColor, trail: readonly Point[], isEven: boolean, style: MarkStyle, picture: Size): Mark {
  const from = inside(trail[0], picture), to = inside(trail[trail.length - 1], picture)
  switch (kind) {
    case 'arrow': return { id, color, kind, from, to: isEven ? straightTo(from, to, picture) : to, line: style.line, head: style.head }
    case 'pen': return { id, color, kind, points: trail.map((point) => inside(point, picture)), line: style.line }
    case 'box': return { id, color, kind, area: areaBetween(from, isEven ? squareTo(from, to, picture) : to), line: style.line }
    case 'highlight': return { id, color, kind, area: areaBetween(from, isEven ? squareTo(from, to, picture) : to) }
    case 'hide': return { id, color: 'black', kind, area: wholePixels(areaBetween(from, isEven ? squareTo(from, to, picture) : to), picture) }
  }
}

export function isTooSmall(mark: Mark, { line }: MarkStyle): boolean {
  const { width, height } = boundsOf(mark)
  return mark.kind !== 'pen' && Math.max(width, height) < (mark.kind === 'hide' ? line : line * 2)
}

export function recolored(mark: Mark, color: MarkColor): Mark {
  return colorsFor(mark.kind).includes(color) ? { ...mark, color } : mark
}

export function fitPicture({ width, height }: Size, room: Size, pad: { x: number; top: number; bottom: number }): { x: number; y: number; z: number } {
  const across = Math.min(1, (room.width - pad.x * 2) / width)
  const whole = Math.min(across, (room.height - pad.top - pad.bottom) / height)
  const z = Math.max(0.01, whole < across / 3 ? across : whole)
  return { z, x: (room.width - width * z) / 2, y: Math.max(pad.top, pad.top + (room.height - pad.top - pad.bottom - height * z) / 2) }
}
