import type { Item } from '@shared/types'

export interface Box { x: number; y: number; w: number; h: number }

export interface MasonryLayout {
  boxes: Box[]
  height: number
  columns: number
}

export const GAP = 16
const MIN_COLUMN = 200
const TEXT_PAD = 32
const LINE = 22
export const MUSIC_CAPTION = 44

export type TileKind = 'picture' | 'music' | 'note' | 'link'

export function tileKind(item: Item): TileKind {
  if (item.type === 'music') return 'music'
  if (item.thumb && item.width > 0) return 'picture'
  return item.type === 'note' ? 'note' : 'link'
}

export function textLines(item: Item, width: number): number {
  const perLine = Math.max(12, Math.floor((width - TEXT_PAD) / 7.4))
  const kind = tileKind(item)
  const text = kind === 'note' ? item.note || item.title : item.title
  return Math.min(kind === 'note' ? 8 : 3, Math.max(kind === 'note' ? 2 : 1, Math.ceil(text.length / perLine)))
}

function tileHeight(item: Item, width: number): number {
  const kind = tileKind(item)
  if (kind === 'picture') return Math.round(width * Math.min(2.4, Math.max(0.42, item.height / item.width)))
  if (kind === 'music') return width + MUSIC_CAPTION
  if (kind === 'note') return TEXT_PAD + textLines(item, width) * LINE
  return TEXT_PAD + textLines(item, width) * LINE + 28
}

export function layoutMasonry(items: Item[], width: number): MasonryLayout {
  const columns = Math.max(2, Math.floor((width + GAP) / (MIN_COLUMN + GAP)))
  const w = Math.floor((width - GAP * (columns - 1)) / columns)
  const heights = new Array<number>(columns).fill(0)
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
