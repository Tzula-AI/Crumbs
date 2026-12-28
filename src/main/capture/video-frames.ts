import type { Rect } from '@shared/capture'
import { sharedShare, type DetectedBox } from './detect'
import { CELL, type Movement } from './movement'
import type { ScreenPicture } from './picture'

type Pixels = Pick<ScreenPicture, 'width' | 'height' | 'bgra'>
type Colour = readonly [number, number, number]
type Side = 'left' | 'top' | 'right' | 'bottom'
interface Edges { left: number; top: number; right: number; bottom: number }

const SAME = 14
const STEP = 4
const LEAST_PLAIN = 0.94
const LARGEST_SHARE = 0.75
const LARGEST_GROWTH = 4
const PADDING_PLAIN = 0.97
const CARD_PLAIN = 0.7
const LEAST_CARD_SHARE = 0.04
const LEAST_CARD_SPREAD = 0.25
const LEAST_PART = 0.25
const EXPLAINED = 0.85
const EDGING = 0.12
const MOST_SURFACE = 0.3
const MOST_LAYERS = 3
const SIDES: readonly Side[] = ['left', 'top', 'right', 'bottom']

export function findVideos(picture: Pixels, boxes: readonly DetectedBox[], movement: Movement): Rect[] {
  const pictures = [...boxes.filter((box) => box.kind === 'picture' && movement.isIn(box)), ...movement.patches.filter((patch) => movement.isIn(patch) && !isDrawnOnSurface(picture, patch))]
  const cards = boxes.filter((box) => box.kind === 'card' && !touchesEdge(box, picture) && movesAllOver(box, movement))
  const starts = [...pictures, ...cards.filter((box) => !isExplainedByParts(box, [...pictures, ...cards], movement))]
  const frames: Rect[] = []
  for (const start of starts) {
    const frame = frameAround(picture, start)
    if (!frames.some((other) => sharedShare(other, frame) > 0.92)) frames.push(frame)
  }
  return frames
}

const touchesEdge = ({ x, y, width, height }: Rect, screen: Pixels) => x <= 1 || y <= 1 || x + width >= screen.width - 1 || y + height >= screen.height - 1

function isDrawnOnSurface(picture: Pixels, patch: Rect): boolean {
  const edges = snapped(picture, edgesOf(patch))
  const surface = plainLine(picture, edges, 'left')
  if (!surface) return false
  let [same, total] = [0, 0]
  for (let y = edges.top; y < edges.bottom; y += STEP) {
    for (let x = edges.left; x < edges.right; x += STEP) {
      if (isSame(colourAt(picture, x, y), surface)) same++
      total++
    }
  }
  return same >= total * MOST_SURFACE
}

function movesAllOver(box: Rect, movement: Movement): boolean {
  if (!movement.isIn(box)) return false
  const { share, spread } = movement.in(box)
  return share >= LEAST_CARD_SHARE && spread >= LEAST_CARD_SPREAD
}

function isExplainedByParts(box: Rect, moving: readonly Rect[], movement: Movement): boolean {
  const parts = moving.filter((part) => part !== box && isInside(part, box) && sizeOf(part) >= sizeOf(box) * LEAST_PART && sharedShare(part, box) < 0.92)
  const outermost = parts.filter((part) => !parts.some((other) => other !== part && sizeOf(other) > sizeOf(part) && isInside(part, other)))
  return outermost.reduce((total, part) => total + movement.in(widened(part)).cells, 0) >= movement.in(box).cells * EXPLAINED
}

function frameAround(picture: Pixels, start: Rect): Rect {
  let frame = snapped(picture, edgesOf(start))
  for (let layer = 0; layer < MOST_LAYERS; layer++) {
    const next = nextFrame(picture, frame)
    if (!next) break
    frame = next
  }
  return { x: frame.left, y: frame.top, width: frame.right - frame.left, height: frame.bottom - frame.top }
}

function snapped(picture: Pixels, start: Edges): Edges {
  const edges = { ...start }
  for (const side of SIDES) {
    const moving = { ...edges }
    for (let steps = 0; steps <= CELL * 2; steps++) {
      if (plainLine(picture, moving, side)) {
        edges[side] = moving[side]
        break
      }
      if (!step(picture, moving, side)) break
    }
  }
  return trimmed(picture, edges)
}

function trimmed(picture: Pixels, start: Edges): Edges {
  const edges = { ...start }
  for (const side of SIDES) {
    const outside = plainLine(picture, edges, side)
    const inward = side === 'left' || side === 'top' ? 1 : -1
    while (outside && edges.right - edges.left > CELL && edges.bottom - edges.top > CELL) {
      const smaller = { ...edges, [side]: edges[side] + inward }
      if (!isLine(picture, smaller, side, outside)) break
      edges[side] = smaller[side]
    }
  }
  return edges
}

function nextFrame(picture: Pixels, inner: Edges): Edges | null {
  const candidates = SIDES
    .map((side) => backdropBeyond(picture, inner, side))
    .filter((colour) => colour !== null)
    .map((colour) => growUntil(picture, inner, colour))
    .filter((edges) => edges !== null && areaOf(edges) > areaOf(inner) * 1.01)
    .filter((edges) => edges !== null && isPartOfVideo(picture, inner, edges)) as Edges[]
  return candidates.sort((one, other) => areaOf(one) - areaOf(other))[0] ?? null
}

function backdropBeyond(picture: Pixels, edges: Edges, side: Side): Colour | null {
  const near = plainLine(picture, edges, side)
  if (!near) return null
  const surrounds = SIDES.every((other) => isLine(picture, edges, other, near))
  if (!surrounds) return near
  const moving = { ...edges }
  while (step(picture, moving, side)) {
    if (isLine(picture, { ...edges, [side]: moving[side] }, side, near)) continue
    for (let further = 0; further < STEP; further++) {
      const beyond = plainLine(picture, { ...edges, [side]: moving[side] }, side)
      if (beyond && !isSame(beyond, near)) return beyond
      if (!step(picture, moving, side)) return null
    }
    return null
  }
  return null
}

function growUntil(picture: Pixels, inner: Edges, backdrop: Colour): Edges | null {
  const edges = { ...inner }
  const most = Math.min(areaOf(inner) * LARGEST_GROWTH, picture.width * picture.height * LARGEST_SHARE)
  for (let isSettled = false; !isSettled;) {
    isSettled = true
    for (const side of SIDES) {
      while (!isLine(picture, edges, side, backdrop)) {
        if (!step(picture, edges, side) || areaOf(edges) > most) return null
        isSettled = false
      }
    }
  }
  return edges
}

function isPartOfVideo(picture: Pixels, inner: Edges, outer: Edges): boolean {
  const counts = new Map<number, number>()
  if (areaOf(outer) - areaOf(inner) <= areaOf(inner) * EDGING) return true
  let total = 0
  for (let y = outer.top; y < outer.bottom; y += STEP) {
    for (let x = outer.left; x < outer.right; x += STEP) {
      if (y >= inner.top && y < inner.bottom && x >= inner.left && x < inner.right) continue
      const [blue, green, red] = colourAt(picture, x, y)
      const shade = (blue >> 4) | ((green >> 4) << 4) | ((red >> 4) << 8)
      counts.set(shade, (counts.get(shade) ?? 0) + 1)
      total++
    }
  }
  const plain = Math.max(0, ...counts.values()) / Math.max(1, total)
  const isAround = SIDES.every((side) => outer[side] !== inner[side])
  return (isAround && plain >= PADDING_PLAIN) || plain < CARD_PLAIN
}

function step({ width, height }: Pixels, edges: Edges, side: Side): boolean {
  if (side === 'left' || side === 'top') return edges[side] > 1 && edges[side]-- > 0
  return edges[side] < (side === 'right' ? width : height) - 1 && edges[side]++ > 0
}

function lineOf(edges: Edges, side: Side): { length: number; at(along: number): [number, number] } {
  const isUpright = side === 'left' || side === 'right'
  const across = side === 'left' || side === 'top' ? edges[side] - 1 : edges[side]
  const start = isUpright ? edges.top : edges.left
  const length = isUpright ? edges.bottom - edges.top : edges.right - edges.left
  return { length, at: (along) => (isUpright ? [across, start + along] : [start + along, across]) }
}

function plainLine(picture: Pixels, edges: Edges, side: Side): Colour | null {
  const { length, at } = lineOf(edges, side)
  for (const place of [0.5, 0.2, 0.8]) {
    const colour = colourAt(picture, ...at(Math.floor(length * place)))
    if (isLine(picture, edges, side, colour)) return colour
  }
  return null
}

function isLine(picture: Pixels, edges: Edges, side: Side, colour: Colour): boolean {
  const { length, at } = lineOf(edges, side)
  let [same, total] = [0, 0]
  for (let along = 0; along < length; along += STEP) {
    if (isSame(colourAt(picture, ...at(along)), colour)) same++
    total++
  }
  return same >= total * LEAST_PLAIN
}

function colourAt({ bgra, width, height }: Pixels, x: number, y: number): Colour {
  const at = (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4
  return [bgra[at], bgra[at + 1], bgra[at + 2]]
}

const isSame = (one: Colour, other: Colour) => one.every((value, channel) => Math.abs(value - other[channel]) <= SAME)
const widened = ({ x, y, width, height }: Rect): Rect => ({ x: x - CELL * 2, y: y - CELL * 2, width: width + CELL * 4, height: height + CELL * 4 })
const sizeOf = ({ width, height }: Rect) => width * height
const areaOf = ({ left, top, right, bottom }: Edges) => (right - left) * (bottom - top)
const edgesOf = ({ x, y, width, height }: Rect): Edges => ({ left: x, top: y, right: x + width, bottom: y + height })
const isInside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x - 3 && inner.y >= outer.y - 3 && inner.x + inner.width <= outer.x + outer.width + 3 && inner.y + inner.height <= outer.y + outer.height + 3
