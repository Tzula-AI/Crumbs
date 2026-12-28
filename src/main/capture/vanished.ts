import type { Rect } from '@shared/capture'
import { contains } from '../geometry'

interface Pixels {
  width: number
  height: number
  bgra: Buffer
}

const CELL = 8
const DIMMED = 0.88
const SAME = 14
const EDGE = 40
const SMALLEST = { width: 80, height: 56 }
const LEAST_EDGES = 60
const MOST_SHARED = 0.45
const LEAST_FILLED = 0.35
const INSET = 6

export function findVanished(before: Pixels, soon: Pixels, later: Pixels, covered: readonly Rect[]): Rect | null {
  if (soon.width !== before.width || later.width !== before.width || soon.height !== before.height || later.height !== before.height) return null
  const { width, height } = before
  const columns = Math.floor(width / CELL)
  const rows = Math.floor(height / CELL)
  const isChanged = new Uint8Array(columns * rows)
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = column * CELL
      const y = row * CELL
      if (covered.some((area) => contains(area, { x, y }))) continue
      let changed = 0
      let moving = 0
      for (const [across, down] of [[1, 1], [5, 1], [3, 4], [1, 6], [6, 6]]) {
        const at = ((y + down) * width + x + across) * 4
        if (differs(before.bgra, soon.bgra, at, true)) changed++
        if (differs(soon.bgra, later.bgra, at, false)) moving++
      }
      if (changed >= 2 && !moving) isChanged[row * columns + column] = 1
    }
  }
  return joinCells(isChanged, columns, rows).find((area) => looksLikeMenu(before, soon, area)) ?? null
}

function differs(before: Buffer, after: Buffer, at: number, mayBeDimmed: boolean): boolean {
  let plain = 0
  let dimmed = 0
  for (let channel = 0; channel < 3; channel++) {
    plain = Math.max(plain, Math.abs(after[at + channel] - before[at + channel]))
    dimmed = Math.max(dimmed, Math.abs(after[at + channel] - before[at + channel] * DIMMED))
  }
  return plain > SAME && !(mayBeDimmed && dimmed <= SAME)
}

function joinCells(isChanged: Uint8Array, columns: number, rows: number): Rect[] {
  const areas: Rect[] = []
  const stack: number[] = []
  for (let start = 0; start < isChanged.length; start++) {
    if (!isChanged[start]) continue
    let left = columns, top = rows, right = 0, bottom = 0, count = 0
    stack.push(start)
    isChanged[start] = 0
    while (stack.length) {
      const cell = stack.pop()!
      const column = cell % columns
      const row = (cell - column) / columns
      left = Math.min(left, column)
      right = Math.max(right, column)
      top = Math.min(top, row)
      bottom = Math.max(bottom, row)
      count++
      for (let nearRow = Math.max(0, row - 2); nearRow <= Math.min(rows - 1, row + 2); nearRow++) {
        for (let nearColumn = Math.max(0, column - 2); nearColumn <= Math.min(columns - 1, column + 2); nearColumn++) {
          const near = nearRow * columns + nearColumn
          if (!isChanged[near]) continue
          isChanged[near] = 0
          stack.push(near)
        }
      }
    }
    const area = { x: left * CELL, y: top * CELL, width: (right - left + 1) * CELL, height: (bottom - top + 1) * CELL }
    const filled = count / ((right - left + 1) * (bottom - top + 1))
    if (area.width >= SMALLEST.width && area.height >= SMALLEST.height && filled >= LEAST_FILLED) areas.push(area)
  }
  return areas
}

function looksLikeMenu(before: Pixels, after: Pixels, area: Rect): boolean {
  let edgesBefore = 0
  let shared = 0
  for (let y = area.y + INSET; y < area.y + area.height - INSET; y += 2) {
    for (let x = area.x + INSET; x < area.x + area.width - INSET; x++) {
      const at = (y * before.width + x) * 4
      if (!isEdge(before.bgra, at)) continue
      edgesBefore++
      if (isEdge(after.bgra, at)) shared++
    }
  }
  return edgesBefore >= LEAST_EDGES && shared <= edgesBefore * MOST_SHARED
}

const isEdge = (bgra: Buffer, at: number) => Math.abs(bgra[at + 1] - bgra[at + 5]) > EDGE
