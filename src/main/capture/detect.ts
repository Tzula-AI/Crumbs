import type { PartKind, Rect } from '@shared/capture'

export interface DetectedBox extends Rect {
  kind: Extract<PartKind, 'card' | 'picture' | 'video' | 'button' | 'text' | 'section'>
}

interface Region extends Rect {
  area: number
}

const SAME_COLOUR = 4
const SMALLEST = { width: 14, height: 12 }
const SIDE_SAMPLES = 40
const DEEPEST_SIDE = 24
const SIDE_COVERED = 0.62
const BACKDROP_SHARE = 0.35
const CELL = 2
const PICTURE_EDGE = 36
const PICTURE_DENSITY = 0.55
const TALLEST_LINE = 90
const LARGEST_CORNER = 40
const CORNER_SLACK = 3
const LINE_GAP = 0.9
const SMALL_PICTURE = { edge: 18, density: 0.77, squareness: 0.8 }
const BUTTON = { height: 64, width: 420 }
const WIDE_SECTION = 0.6
const THICKEST_RULE = 2
const SHORTEST_RULE = 48
const MOST_ATOMS = 9000

export function detectBoxes(pixels: Uint32Array, width: number, height: number): DetectedBox[] {
  const labels = new Int32Array(width * height)
  const regions = labelRegions(pixels, labels, width, height)
  const screenArea = width * height
  const surfaces: Region[] = []
  const isDetail = new Uint8Array(regions.length)
  regions.forEach((region, label) => {
    if (isSurface(region, label, labels, width)) surfaces.push(region)
    else if (region.width * region.height < screenArea * BACKDROP_SHARE && !isRule(region)) isDetail[label] = 1
  })
  surfaces.sort((a, b) => sizeOf(a) - sizeOf(b))
  const atoms = joinDetail(labels, isDetail, width, height)
  const pictures = atoms.filter(isPicture)
  const parentOf = parentFinder(surfaces, width, height)
  const marks = atoms.filter((atom) => !isPicture(atom) && atom.height <= TALLEST_LINE && atom.area > 3).slice(0, MOST_ATOMS)
  const texts = joinText(marks, parentOf).filter((text) => !pictures.some((picture) => encloses(picture, text)) && !surfaces.some((surface) => isRoundedCorner(text, surface)))
  const cards = pictures.flatMap((picture) => captioned(picture, texts, parentOf))

  return withoutRepeats([
    ...pictures.map((box) => named(box, 'picture')),
    ...surfaces.filter((box) => !pictures.some((picture) => isMostlySame(picture, box))).map((box) => named(box, kindOfSurface(box, width))),
    ...cards.map((box) => named(box, 'card')),
    ...texts.filter((box) => box.width >= SMALLEST.width && box.height >= 8).map((box) => named(withLineHeight(box, width, height), 'text'))
  ])
}

export function boxesAt(boxes: readonly DetectedBox[], x: number, y: number): DetectedBox[] {
  const under = boxes.filter((box) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)
  under.sort((a, b) => sizeOf(a) - sizeOf(b))
  const chain: DetectedBox[] = []
  for (const box of under) if (!chain.length || encloses(box, chain[chain.length - 1])) chain.push(box)
  return chain
}

const isRule = ({ width, height }: Rect) => Math.min(width, height) <= THICKEST_RULE && Math.max(width, height) >= SHORTEST_RULE
const sizeOf = (box: Rect) => box.width * box.height
const right = (box: Rect) => box.x + box.width
const bottom = (box: Rect) => box.y + box.height
const named = ({ x, y, width, height }: Rect, kind: DetectedBox['kind']): DetectedBox => ({ x, y, width, height, kind })

const encloses = (outer: Rect, inner: Rect, slack = 3) =>
  outer.x <= inner.x + slack && outer.y <= inner.y + slack && right(outer) >= right(inner) - slack && bottom(outer) >= bottom(inner) - slack

function overlap(a: Rect, b: Rect): number {
  const wide = Math.min(right(a), right(b)) - Math.max(a.x, b.x)
  const tall = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)
  return wide > 0 && tall > 0 ? wide * tall : 0
}

export function sharedShare(a: Rect, b: Rect): number {
  const shared = overlap(a, b)
  return shared / (sizeOf(a) + sizeOf(b) - shared)
}

const isMostlySame = (a: Rect, b: Rect) => sharedShare(a, b) > 0.92

function isRoundedCorner(box: Rect, surface: Rect): boolean {
  if (Math.max(box.width, box.height) > LARGEST_CORNER || sizeOf(surface) < sizeOf(box) * 4) return false
  const touchesSide = Math.min(Math.abs(box.x - surface.x), Math.abs(right(box) - right(surface))) <= CORNER_SLACK
  const touchesEnd = Math.min(Math.abs(box.y - surface.y), Math.abs(bottom(box) - bottom(surface))) <= CORNER_SLACK
  return touchesSide && touchesEnd
}

function withoutRepeats(boxes: DetectedBox[]): DetectedBox[] {
  const kept: DetectedBox[] = []
  for (const box of boxes) if (!kept.some((other) => isMostlySame(other, box))) kept.push(box)
  return kept
}

function isAlike(a: number, b: number): boolean {
  if (a === b) return true
  const red = Math.abs(((a >>> 16) & 255) - ((b >>> 16) & 255))
  const green = Math.abs(((a >>> 8) & 255) - ((b >>> 8) & 255))
  const blue = Math.abs((a & 255) - (b & 255))
  return red + green + blue <= SAME_COLOUR
}

function labelRegions(pixels: Uint32Array, labels: Int32Array, width: number, height: number): Region[] {
  const parents = new Int32Array(width * height + 1)
  let count = 0
  const root = (label: number) => {
    while (parents[label] !== label) {
      parents[label] = parents[parents[label]]
      label = parents[label]
    }
    return label
  }
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at++) {
      const pixel = pixels[at]
      let label = x > 0 && isAlike(pixel, pixels[at - 1]) ? labels[at - 1] : -1
      if (y > 0 && isAlike(pixel, pixels[at - width])) {
        const above = labels[at - width]
        if (label < 0) label = above
        else if (label !== above) {
          const a = root(label)
          const b = root(above)
          if (a !== b) parents[Math.max(a, b)] = Math.min(a, b)
        }
      }
      if (label < 0) {
        label = count++
        parents[label] = label
      }
      labels[at] = label
    }
  }
  const compact = new Int32Array(count)
  let regionCount = 0
  for (let label = 0; label < count; label++) compact[label] = parents[label] === label ? regionCount++ : compact[root(label)]
  const area = new Int32Array(regionCount)
  const left = new Int32Array(regionCount).fill(width)
  const top = new Int32Array(regionCount).fill(height)
  const farRight = new Int32Array(regionCount)
  const low = new Int32Array(regionCount)
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at++) {
      const region = (labels[at] = compact[labels[at]])
      area[region]++
      if (x < left[region]) left[region] = x
      if (x > farRight[region]) farRight[region] = x
      if (y < top[region]) top[region] = y
      if (y > low[region]) low[region] = y
    }
  }
  return Array.from(area, (size, region) => ({
    x: left[region], y: top[region], width: farRight[region] - left[region] + 1, height: low[region] - top[region] + 1, area: size
  }))
}

function isSurface(region: Region, label: number, labels: Int32Array, screenWidth: number): boolean {
  const { x, y, width, height, area } = region
  if (width < SMALLEST.width || height < SMALLEST.height) return false
  const short = Math.min(width, height)
  if (short < 64 && area < width * height * 0.55) return false
  const depth = Math.min(DEEPEST_SIDE, Math.max(2, Math.round(short * 0.3)))
  const isCovered = (length: number, pixelAt: (along: number, deep: number) => number) => {
    let hits = 0
    for (let sample = 0; sample < SIDE_SAMPLES; sample++) {
      const along = Math.floor(((sample + 0.5) * length) / SIDE_SAMPLES)
      for (let deep = 0; deep < depth; deep++) {
        if (labels[pixelAt(along, deep)] !== label) continue
        hits++
        break
      }
    }
    return hits >= SIDE_SAMPLES * SIDE_COVERED
  }
  const at = (column: number, row: number) => row * screenWidth + column
  return isCovered(width, (along, deep) => at(x + along, y + deep))
    && isCovered(width, (along, deep) => at(x + along, y + height - 1 - deep))
    && isCovered(height, (along, deep) => at(x + deep, y + along))
    && isCovered(height, (along, deep) => at(x + width - 1 - deep, y + along))
}

function joinDetail(labels: Int32Array, isDetail: Uint8Array, width: number, height: number): Region[] {
  const columns = Math.ceil(width / CELL)
  const rows = Math.ceil(height / CELL)
  const weights = new Uint8Array(columns * rows)
  for (let y = 0, at = 0; y < height; y++) {
    const row = (y >> 1) * columns
    for (let x = 0; x < width; x++, at++) if (isDetail[labels[at]]) weights[row + (x >> 1)]++
  }
  const atoms: Region[] = []
  const stack: number[] = []
  for (let start = 0; start < weights.length; start++) {
    if (!weights[start]) continue
    let left = columns, top = rows, farRight = 0, low = 0, area = 0
    stack.push(start)
    area += weights[start]
    weights[start] = 0
    while (stack.length) {
      const cell = stack.pop()!
      const column = cell % columns
      const row = (cell - column) / columns
      if (column < left) left = column
      if (column > farRight) farRight = column
      if (row < top) top = row
      if (row > low) low = row
      for (let nearRow = Math.max(0, row - 1); nearRow <= Math.min(rows - 1, row + 1); nearRow++) {
        for (let nearColumn = Math.max(0, column - 1); nearColumn <= Math.min(columns - 1, column + 1); nearColumn++) {
          const near = nearRow * columns + nearColumn
          if (!weights[near]) continue
          area += weights[near]
          weights[near] = 0
          stack.push(near)
        }
      }
    }
    atoms.push({
      x: left * CELL, y: top * CELL, area,
      width: Math.min(width, (farRight + 1) * CELL) - left * CELL,
      height: Math.min(height, (low + 1) * CELL) - top * CELL
    })
  }
  return atoms
}

function isPicture({ width, height, area }: Region): boolean {
  const short = Math.min(width, height)
  const density = area / (width * height)
  if (short >= PICTURE_EDGE) return density >= PICTURE_DENSITY
  return short >= SMALL_PICTURE.edge && density >= SMALL_PICTURE.density && short >= Math.max(width, height) * SMALL_PICTURE.squareness
}

function parentFinder(surfaces: Region[], width: number, height: number): (box: Rect) => Region {
  const screen = { x: 0, y: 0, width, height, area: width * height }
  const found = new Map<Rect, Region>()
  return (box) => {
    let parent = found.get(box)
    if (!parent) {
      parent = surfaces.find((surface) => sizeOf(surface) > sizeOf(box) && encloses(surface, box, 1)) ?? screen
      found.set(box, parent)
    }
    return parent
  }
}

const joined = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y }
}

type TextBlock = Rect & { lineHeight: number }

function joinText(marks: Region[], parentOf: (box: Rect) => Region): TextBlock[] {
  const byParent = Map.groupBy(marks, parentOf)
  return [...byParent.values()].flatMap((siblings) => joinLines(joinMarks(siblings)))
}

function joinMarks(marks: Rect[]): Rect[] {
  const lines: Rect[] = []
  for (const mark of [...marks].sort((a, b) => a.x - b.x)) {
    let best = -1
    let nearest = Infinity
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      const tall = Math.max(line.height, mark.height)
      const gap = mark.x - right(line)
      const shared = Math.min(bottom(line), bottom(mark)) - Math.max(line.y, mark.y)
      if (gap < nearest && gap <= Math.max(5, tall * 0.65) && shared >= Math.min(line.height, mark.height) * 0.5) {
        best = index
        nearest = gap
      }
    }
    if (best < 0) lines.push(mark)
    else lines[best] = joined(lines[best], mark)
  }
  return lines
}

function joinLines(lines: Rect[]): TextBlock[] {
  const blocks: { box: Rect; last: Rect }[] = []
  for (const line of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const block = blocks.find(({ box, last }) => {
      const tall = Math.min(last.height, line.height)
      const gap = line.y - bottom(last)
      const isAligned = Math.abs(last.x - line.x) <= 4 || Math.abs(box.x - line.x) <= 4 || Math.abs(last.x + last.width / 2 - line.x - line.width / 2) <= 4
      return gap >= -tall * 0.4 && gap <= Math.max(last.height, line.height) * LINE_GAP && Math.max(last.height, line.height) <= tall * 1.7 && isAligned
    })
    if (block) {
      block.box = joined(block.box, line)
      block.last = line
    } else blocks.push({ box: line, last: line })
  }
  return blocks.map(({ box, last }) => ({ ...box, lineHeight: last.height }))
}

function captioned(picture: Region, texts: Rect[], parentOf: (box: Rect) => Region): Rect[] {
  const parent = parentOf(picture)
  const below = texts
    .filter((text) => parentOf(text) === parent && text.y >= bottom(picture) - 2 && text.x >= picture.x - 6 && right(text) <= right(picture) + 6)
    .sort((a, b) => a.y - b.y)
  let card: Rect = picture
  for (const text of below) {
    if (text.y - bottom(card) > 26) break
    card = joined(card, text)
  }
  return card === picture ? [] : [card]
}

function kindOfSurface(box: Region, screenWidth: number): DetectedBox['kind'] {
  if (box.height <= BUTTON.height && box.width <= BUTTON.width) return 'button'
  return box.width >= screenWidth * WIDE_SECTION ? 'section' : 'card'
}

function withLineHeight(box: TextBlock, width: number, height: number): Rect {
  const around = Math.max(2, Math.round(box.lineHeight * 0.18))
  const x = Math.max(0, box.x - 2)
  const y = Math.max(0, box.y - around)
  return { x, y, width: Math.min(width, right(box) + 2) - x, height: Math.min(height, bottom(box) + around) - y }
}
