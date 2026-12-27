export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export const columnWidth = 240
const gap = 24
const minColumns = 4
const maxColumns = 6
const heightWithoutPicture = 160

export function defaultHeight(width: number, height: number): number {
  return width && height ? Math.max(1, Math.round((columnWidth * height) / width)) : heightWithoutPicture
}

export function placeNext(taken: readonly Box[], height: number): Box {
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  for (const box of taken) {
    left = Math.min(left, box.x)
    right = Math.max(right, box.x + box.w)
    top = Math.min(top, box.y)
  }
  if (!taken.length) left = right = top = 0

  const step = columnWidth + gap
  const columns = Math.min(maxColumns, Math.max(minColumns, Math.floor((right - left + gap) / step)))
  const next: Box = { x: left, y: Infinity, w: columnWidth, h: height }
  for (let column = 0; column < columns; column++) {
    const x = left + column * step
    let y = top
    for (const box of taken) {
      if (box.x < x + step && box.x + box.w + gap > x) y = Math.max(y, box.y + box.h + gap)
    }
    if (y < next.y) {
      next.x = x
      next.y = y
    }
  }
  return next
}

export function isFree(taken: readonly Box[], box: Box): boolean {
  return !taken.some(
    (other) => other.x < box.x + box.w && other.x + other.w > box.x && other.y < box.y + box.h && other.y + other.h > box.y
  )
}
