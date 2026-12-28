import type { Rect } from '@shared/capture'
import type { ScreenPicture } from './picture'

type Pixels = Pick<ScreenPicture, 'width' | 'height' | 'bgra'>

export const CELL = 24
const BLOCKS = 4
const BLOCK = CELL / BLOCKS
const SAMPLES = [1, 4]
const LEAST_CHANGE = 5
const DIMMED = 0.88
const LEAST_CELLS = 6
const LEAST_SHARE = 0.02
const LEAST_PATCH = 6
const DENSE = 0.6

interface Moved {
  cells: number
  share: number
  spread: number
}

export interface Movement {
  isIn(area: Rect): boolean
  in(area: Rect): Moved
  patches: Rect[]
}

export function findMovement([first, second, third]: readonly [Pixels, Pixels, Pixels]): Movement {
  const [early, late] = [movedBetween(first, second), movedBetween(second, third)]
  const isEnough = ({ cells, share }: Moved) => cells >= LEAST_CELLS && share >= LEAST_SHARE
  return { isIn: (area) => isEnough(early.in(area)) && isEnough(late.in(area)), in: late.in, patches: late.patches() }
}

function movedBetween(before: Pixels, later: Pixels): { in(area: Rect): Moved; patches(): Rect[] } {
  const columns = Math.floor(before.width / CELL)
  const rows = Math.floor(before.height / CELL)
  const isMoving = new Uint8Array(columns * rows)
  if (later.width === before.width && later.height === before.height) {
    const [one, other] = [new Float32Array(BLOCKS * BLOCKS), new Float32Array(BLOCKS * BLOCKS)]
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [light, laterLight] = [readCell(before, column, row, one), readCell(later, column, row, other)]
        if (changeBesidesLight(one, other) > LEAST_CHANGE || !isSameLight(light, laterLight)) isMoving[row * columns + column] = 1
      }
    }
  }
  const movedIn = ({ x, y, width, height }: Rect): Moved => {
    const [left, top] = [Math.max(0, Math.ceil(x / CELL) + 1), Math.max(0, Math.ceil(y / CELL) + 1)]
    const [right, bottom] = [Math.min(columns, Math.floor((x + width) / CELL) - 1), Math.min(rows, Math.floor((y + height) / CELL) - 1)]
    let [cells, fromLeft, fromTop, toRight, toBottom] = [0, right, bottom, left, top]
    for (let row = top; row < bottom; row++) {
      for (let column = left; column < right; column++) {
        if (!isMoving[row * columns + column]) continue
        cells++
        fromLeft = Math.min(fromLeft, column)
        toRight = Math.max(toRight, column + 1)
        fromTop = Math.min(fromTop, row)
        toBottom = Math.max(toBottom, row + 1)
      }
    }
    const all = Math.max(1, (right - left) * (bottom - top))
    return { cells, share: cells / all, spread: cells ? ((toRight - fromLeft) * (toBottom - fromTop)) / all : 0 }
  }
  return { in: movedIn, patches: () => patchesOf(isMoving, columns, rows) }
}

function patchesOf(isMoving: Uint8Array, columns: number, rows: number): Rect[] {
  const isLeft = isMoving.slice()
  const patches: Rect[] = []
  const stack: number[] = []
  for (let start = 0; start < isLeft.length; start++) {
    if (!isLeft[start]) continue
    let [left, top, right, bottom, count] = [columns, rows, 0, 0, 0]
    stack.push(start)
    isLeft[start] = 0
    while (stack.length) {
      const cell = stack.pop()!
      const column = cell % columns
      const row = (cell - column) / columns
      left = Math.min(left, column)
      right = Math.max(right, column + 1)
      top = Math.min(top, row)
      bottom = Math.max(bottom, row + 1)
      count++
      for (const [nextColumn, nextRow] of [[column - 1, row], [column + 1, row], [column, row - 1], [column, row + 1]]) {
        const next = nextRow * columns + nextColumn
        if (nextColumn < 0 || nextColumn >= columns || !isLeft[next]) continue
        isLeft[next] = 0
        stack.push(next)
      }
    }
    if (Math.min(right - left, bottom - top) >= LEAST_PATCH && count >= (right - left) * (bottom - top) * DENSE) {
      patches.push({ x: (left + 1) * CELL, y: (top + 1) * CELL, width: (right - left - 2) * CELL, height: (bottom - top - 2) * CELL })
    }
  }
  return patches
}

function readCell({ bgra, width }: Pixels, column: number, row: number, blocks: Float32Array): number {
  let total = 0
  for (let block = 0; block < blocks.length; block++) {
    const x = column * CELL + (block % BLOCKS) * BLOCK
    const y = row * CELL + Math.floor(block / BLOCKS) * BLOCK
    let light = 0
    for (const down of SAMPLES) {
      for (const across of SAMPLES) {
        const at = ((y + down) * width + x + across) * 4
        light += bgra[at] + bgra[at + 1] * 2 + bgra[at + 2]
      }
    }
    blocks[block] = light / 16
    total += blocks[block]
  }
  const middle = total / blocks.length
  for (let block = 0; block < blocks.length; block++) blocks[block] -= middle
  return middle
}

function isSameLight(before: number, later: number): boolean {
  return [1, DIMMED, 1 / DIMMED].some((factor) => Math.abs(later - before * factor) <= LEAST_CHANGE)
}

function changeBesidesLight(before: Float32Array, later: Float32Array): number {
  let shared = 0
  let power = 0
  for (let block = 0; block < before.length; block++) {
    shared += before[block] * later[block]
    power += before[block] * before[block]
  }
  const gain = power > 1 ? Math.min(1.2, Math.max(0, shared / power)) : 1
  let rest = 0
  for (let block = 0; block < before.length; block++) rest += (later[block] - gain * before[block]) ** 2
  return Math.sqrt(rest / before.length)
}
