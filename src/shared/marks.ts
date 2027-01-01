import type { Point, Size } from './capture'
import type { Area, ItemType } from './types'

export const markColors = ['red', 'yellow', 'blue', 'black'] as const
export type MarkColor = (typeof markColors)[number]

export type Mark = { id: string; color: MarkColor } & (
  | { kind: 'arrow'; from: Point; to: Point; line: number; head: number }
  | { kind: 'box'; area: Area; line: number }
  | { kind: 'pen'; points: Point[]; line: number }
  | { kind: 'highlight'; area: Area }
  | { kind: 'hide'; area: Area }
  | { kind: 'text'; at: Point; text: string; size: number; lines: string[]; width: number }
  | { kind: 'comment'; at: Point; text: string; size: number }
)
export type MarkKind = Mark['kind']

export interface Markup {
  problem: string
  revision: number
  marks: Mark[]
}

export interface MarkupSave {
  revision: number
  marks: Mark[]
  picture: Uint8Array | null
}

export interface MarkupSaved {
  revision: number
  hasChangedHidden: boolean
}

export interface ItemComment {
  page: number
  number: number
  text: string
  color: MarkColor
  across: number
  down: number
}

export const mostWritten = 2000
export const mostPoints = 5000
export const mostMarks = 500
const leastSide = 8
const mostSide = 32_767
const mostPixels = 100_000_000
const notSaved = 'These marks could not be saved.'

export function colorsFor(kind: string): readonly MarkColor[] {
  if (kind === 'hide') return ['black']
  return kind === 'highlight' ? markColors.filter((color) => color !== 'black') : markColors
}

export const hiddenAreas = (marks: readonly Mark[]): Area[] => marks.flatMap((mark) => (mark.kind === 'hide' ? [mark.area] : []))

export function hidesTheSame(one: readonly Mark[], other: readonly Mark[]): boolean {
  const places = (marks: readonly Mark[]) => hiddenAreas(marks).map(({ x, y, width, height }) => [x, y, width, height].join()).sort().join(' ')
  return places(one) === places(other)
}

export function markupProblem({ type, isMoving, width, height }: Size & { type: ItemType; isMoving: boolean }): string {
  if (type !== 'image' && type !== 'component') return 'Only pictures can be marked up.'
  if (isMoving) return 'GIFs and moving pictures cannot be marked up.'
  if (Math.max(width, height) < leastSide) return 'This picture is too small to mark up.'
  if (Math.max(width, height) > mostSide || width * height > mostPixels) return 'This picture is too large to mark up.'
  return ''
}

export function commentsIn(marks: readonly Mark[], page: number, { width, height }: Size): ItemComment[] {
  return marks
    .filter((mark) => mark.kind === 'comment')
    .map(({ at, text, color }, index) => ({
      page, number: index + 1, text: text.trim(), color, across: Math.round((at.x / width) * 100), down: Math.round((at.y / height) * 100)
    }))
    .filter(({ text }) => text)
}

export function commentLine({ page, number, text, across, down }: ItemComment, hasPages: boolean): string {
  return `Comment ${number}${hasPages ? ` on picture ${page + 1}` : ''}, ${across}% across, ${down}% down: ${text.replace(/\s+/g, ' ')}`
}

export function readMarks(given: unknown, size: Size): Mark[] {
  const marks = listOf(given, mostMarks).map((mark) => readMark(fieldsOf(mark), size))
  if (new Set(marks.map(({ id }) => id)).size !== marks.length) throw new Error(notSaved)
  return marks
}

function readMark(mark: Record<string, unknown>, size: Size): Mark {
  const { kind } = mark
  const longest = Math.max(size.width, size.height)
  const point = (value: unknown): Point => {
    const { x, y } = fieldsOf(value)
    return { x: numberIn(x, 0, size.width), y: numberIn(y, 0, size.height) }
  }
  const area = (value: unknown): Area => {
    const { width, height } = fieldsOf(value)
    return { ...point(value), width: numberIn(width, 0, size.width), height: numberIn(height, 0, size.height) }
  }
  const wholeArea = (value: unknown): Area => {
    const given = area(value)
    const { x, y, width, height } = given
    const isInside = width >= 1 && height >= 1 && x + width <= size.width && y + height <= size.height
    if (!isInside || ![x, y, width, height].every(Number.isInteger)) throw new Error(notSaved)
    return given
  }
  const length = (value: unknown) => numberIn(value, 0.5, longest * 2)
  const id = wordsIn(mark.id, 100)
  const color = colorsFor(String(kind)).find((known) => known === mark.color)
  if (!id || !color) throw new Error(notSaved)
  const common = { id, color }
  switch (kind) {
    case 'arrow': return { ...common, kind, from: point(mark.from), to: point(mark.to), line: length(mark.line), head: length(mark.head) }
    case 'box': return { ...common, kind, area: area(mark.area), line: length(mark.line) }
    case 'pen': return { ...common, kind, points: listOf(mark.points, mostPoints, 1).map(point), line: length(mark.line) }
    case 'highlight': return { ...common, kind, area: area(mark.area) }
    case 'hide': return { ...common, kind, area: wholeArea(mark.area) }
    case 'text': {
      const text = wordsIn(mark.text, mostWritten)
      const lines = listOf(mark.lines, mostWritten).map((line) => wordsIn(line, mostWritten))
      const withoutSpaces = (words: string) => words.replace(/\s+/g, '')
      if (!text.trim() || withoutSpaces(lines.join('')) !== withoutSpaces(text)) throw new Error(notSaved)
      return { ...common, kind, at: point(mark.at), text, size: length(mark.size), lines, width: numberIn(mark.width, 0, longest * 4) }
    }
    case 'comment': return { ...common, kind, at: point(mark.at), text: wordsIn(mark.text, mostWritten), size: length(mark.size) }
    default: throw new Error(notSaved)
  }
}

function fieldsOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error(notSaved)
  return value as Record<string, unknown>
}

function listOf(value: unknown, most: number, least = 0): unknown[] {
  if (!Array.isArray(value) || value.length > most || value.length < least) throw new Error(notSaved)
  return value
}

function wordsIn(value: unknown, most: number): string {
  if (typeof value !== 'string' || value.length > most) throw new Error(notSaved)
  return value
}

function numberIn(value: unknown, least: number, most: number): number {
  if (typeof value !== 'number' || !(value >= least && value <= most)) throw new Error(notSaved)
  return value
}
