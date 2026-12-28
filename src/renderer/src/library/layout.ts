import type { Item } from '@shared/types'

export interface Box { x: number; y: number; w: number; h: number }

export interface MasonryLayout {
  boxes: Box[]
  height: number
  columns: number
}

export interface Reserved { columns: number; height: number }

export const GAP = 16
const MIN_COLUMN = 200
const TEXT_PAD = 32
const LINE = 22
export const MUSIC_CAPTION = 44
export const SOUND_WAVE = 96
const WIDE_SCREEN = 9 / 16

export type TileKind = 'picture' | 'video' | 'sound' | 'music' | 'note' | 'link' | 'file'

export function tileKind(item: Item): TileKind {
  if (item.type === 'music' || item.type === 'sound' || item.type === 'video') return item.type
  if (item.thumb && item.width > 0) return 'picture'
  return item.type === 'note' || item.type === 'file' ? item.type : 'link'
}

export function textLines(item: Item, width: number): number {
  const perLine = Math.max(12, Math.floor((width - TEXT_PAD) / 7.4))
  const kind = tileKind(item)
  const text = kind === 'note' ? item.note || item.title : kind === 'link' ? linkLabel(item) : item.title
  return Math.min(kind === 'note' ? 8 : 3, Math.max(kind === 'note' ? 2 : 1, Math.ceil(text.length / perLine)))
}

const PICTURE_PAD = 24
const SMALL_PICTURE = 0.75
const TALLEST = 2.4
const SHORTEST_TILE = 64

export interface PictureFit { h: number; pictureW: number; pictureH: number; fills: boolean }

export function fitPicture(item: Pick<Item, 'width' | 'height'>, width: number): PictureFit {
  const tallest = Math.round(width * TALLEST)
  if (item.width < width * SMALL_PICTURE) {
    const scale = Math.min(1, (tallest - PICTURE_PAD * 2) / item.height)
    const pictureW = Math.round(item.width * scale), pictureH = Math.round(item.height * scale)
    return { h: Math.max(SHORTEST_TILE, pictureH + PICTURE_PAD * 2), pictureW, pictureH, fills: false }
  }
  const natural = Math.round(width * item.height / item.width)
  if (natural > tallest) return { h: tallest, pictureW: Math.round(tallest * item.width / item.height), pictureH: tallest, fills: false }
  if (natural < SHORTEST_TILE) return { h: SHORTEST_TILE, pictureW: width, pictureH: natural, fills: false }
  return { h: natural, pictureW: width, pictureH: natural, fills: true }
}

export function pageTitlesNotOwn(items: Pick<Item, 'title' | 'url'>[]): ReadonlySet<string> {
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const { title, url } of items) {
    if (!url) continue
    if (seen.has(title)) repeated.add(title)
    else seen.add(title)
  }
  return repeated
}

export function hasOwnTitle(item: Pick<Item, 'title' | 'url'>, pageTitles: ReadonlySet<string>): boolean {
  return !item.url || !pageTitles.has(item.title)
}

export function linkLabel(item: Pick<Item, 'title' | 'url'>): string {
  let address: URL
  try { address = new URL(item.url) } catch { return item.title }
  const host = address.hostname.replace(/^www\./, '')
  if (item.title && item.title !== host && item.title !== address.hostname) return item.title
  const rest = decodeURI(address.pathname).replace(/\/$/, '') + address.search
  return rest ? `${host}${rest}` : host
}

export function fadesInto(color: string | undefined): 'light' | 'dark' | undefined {
  if (!color) return undefined
  const value = parseInt(color.slice(1), 16)
  const light = (0.2126 * (value >> 16 & 255) + 0.7152 * (value >> 8 & 255) + 0.0722 * (value & 255)) / 255
  return light > 0.93 ? 'light' : light < 0.14 ? 'dark' : undefined
}

function tileHeight(item: Item, width: number): number {
  const kind = tileKind(item)
  if (kind === 'picture') return fitPicture(item, width).h
  if (kind === 'video') return Math.round(width * (item.width > 0 ? Math.min(2.4, Math.max(0.42, item.height / item.width)) : WIDE_SCREEN))
  if (kind === 'music') return (item.thumb ? width : SOUND_WAVE) + MUSIC_CAPTION
  if (kind === 'sound') return SOUND_WAVE + MUSIC_CAPTION
  if (kind === 'note') return TEXT_PAD + textLines(item, width) * LINE
  return TEXT_PAD + textLines(item, width) * LINE + 28
}

export function columnWidth(width: number, columns: number): number {
  return Math.floor((width - GAP * (columns - 1)) / columns)
}

export function layoutMasonry(items: Item[], width: number, reserved?: Reserved): MasonryLayout {
  const columns = Math.max(2, Math.floor((width + GAP) / (MIN_COLUMN + GAP)))
  const w = columnWidth(width, columns)
  const heights = new Array<number>(columns).fill(0)
  if (reserved) heights.fill(reserved.height + GAP, 0, Math.min(columns, reserved.columns))
  const boxes = items.map(item => {
    let column = 0
    for (let i = 1; i < columns; i++) if (heights[i] < heights[column] - 1) column = i
    const h = tileHeight(item, w)
    const box = { x: column * (w + GAP), y: heights[column], w, h }
    heights[column] += h + GAP
    return box
  })
  return { boxes, height: Math.max(0, ...heights) - GAP, columns }
}
