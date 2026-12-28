import { Model } from './onnx'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

interface Line {
  box: Box
  words: string
}

const maxFindingEdge = 1600
const findingStep = 32
const findingMean = [0.485, 0.456, 0.406]
const findingDeviation = [0.229, 0.224, 0.225]
const textPixel = 0.3
const minTextScore = 0.65
const minTextSide = 3
const growth = 1.5
const lineHeight = 48
const minLineWidth = 320
const maxLineWidth = 2400
const maxLines = 300
const linesAtOnce = 6
const minConfidence = 0.6
const maxText = 20_000

const finder = new Model('find-text.onnx')
const reader = new Model('read-text.onnx')
let characters: Promise<string[]> | null = null

export async function readText(picture: ImageBitmap): Promise<string> {
  const boxes = await findLines(picture)
  if (!boxes.length) return ''
  characters ??= fetch('/models/read-text.yml')
    .then((reply) => reply.text())
    .then(charactersIn)
  const known = await characters
  const byWidth = boxes.toSorted((one, other) => widthOf(one) - widthOf(other))
  const lines: Line[] = []
  for (let at = 0; at < byWidth.length; at += linesAtOnce) {
    lines.push(...(await readLines(picture, byWidth.slice(at, at + linesAtOnce), known)))
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve)
    await promise
  }
  return inReadingOrder(lines).slice(0, maxText)
}

async function findLines(picture: ImageBitmap): Promise<Box[]> {
  const scale = Math.min(1, maxFindingEdge / Math.max(picture.width, picture.height))
  const width = Math.max(findingStep, Math.round((picture.width * scale) / findingStep) * findingStep)
  const height = Math.max(findingStep, Math.round((picture.height * scale) / findingStep) * findingStep)
  const pen = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
  pen.fillStyle = '#ffffff'
  pen.fillRect(0, 0, width, height)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(picture, 0, 0, width, height)
  const { data } = pen.getImageData(0, 0, width, height)
  const input = new Float32Array(3 * width * height)
  for (let pixel = 0; pixel < width * height; pixel++) {
    for (let channel = 0; channel < 3; channel++) {
      const value = data[pixel * 4 + 2 - channel] / 255
      input[channel * width * height + pixel] = (value - findingMean[channel]) / findingDeviation[channel]
    }
  }
  const found = await finder.run({ data: input, dims: [1, 3, height, width] })
  const across = picture.width / width
  const down = picture.height / height
  return textBoxes(found.data, width, height)
    .slice(0, maxLines)
    .map(({ left, top, right, bottom }) => ({
      left: Math.max(0, left * across),
      top: Math.max(0, top * down),
      right: Math.min(picture.width, right * across),
      bottom: Math.min(picture.height, bottom * down)
    }))
}

export function textBoxes(likelihood: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height)
  const boxes: Box[] = []
  const waiting: number[] = []
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || likelihood[start] < textPixel) continue
    let left = width
    let right = 0
    let top = height
    let bottom = 0
    let sum = 0
    let count = 0
    seen[start] = 1
    waiting.push(start)
    while (waiting.length) {
      const pixel = waiting.pop()!
      const x = pixel % width
      const y = (pixel - x) / width
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
      sum += likelihood[pixel]
      count++
      for (const next of [x > 0 ? pixel - 1 : -1, x < width - 1 ? pixel + 1 : -1, pixel - width, pixel + width]) {
        if (next < 0 || next >= seen.length || seen[next] || likelihood[next] < textPixel) continue
        seen[next] = 1
        waiting.push(next)
      }
    }
    const across = right - left
    const down = bottom - top
    if (across < minTextSide || down < minTextSide || sum / count < minTextScore) continue
    const grown = (across * down * growth) / (2 * (across + down))
    boxes.push({ left: left - grown, top: top - grown, right: right + grown, bottom: bottom + grown })
  }
  return boxes
}

async function readLines(picture: ImageBitmap, boxes: readonly Box[], known: readonly string[]): Promise<Line[]> {
  const widths = boxes.map((box) => Math.min(maxLineWidth, Math.max(1, Math.round((lineHeight * widthOf(box)) / (box.bottom - box.top)))))
  const width = Math.ceil(Math.max(minLineWidth, ...widths) / 8) * 8
  const pen = new OffscreenCanvas(width, lineHeight).getContext('2d', { willReadFrequently: true })!
  pen.imageSmoothingQuality = 'high'
  const size = 3 * lineHeight * width
  const input = new Float32Array(boxes.length * size)
  boxes.forEach((box, index) => {
    pen.fillStyle = '#ffffff'
    pen.fillRect(0, 0, width, lineHeight)
    pen.drawImage(picture, box.left, box.top, widthOf(box), box.bottom - box.top, 0, 0, widths[index], lineHeight)
    const { data } = pen.getImageData(0, 0, width, lineHeight)
    for (let y = 0; y < lineHeight; y++) {
      for (let x = 0; x < widths[index]; x++) {
        for (let channel = 0; channel < 3; channel++) {
          input[index * size + (channel * lineHeight + y) * width + x] = data[(y * width + x) * 4 + 2 - channel] / 127.5 - 1
        }
      }
    }
  })
  const { data, dims } = await reader.run({ data: input, dims: [boxes.length, 3, lineHeight, width] })
  const [, steps, classes] = dims
  return boxes.flatMap((box, index) => {
    const words = readSteps(data.subarray(index * steps * classes, (index + 1) * steps * classes), classes, known)
    return words ? [{ box, words }] : []
  })
}

export function readSteps(likelihoods: Float32Array, classes: number, known: readonly string[]): string {
  let words = ''
  let previous = 0
  let sum = 0
  let count = 0
  for (let step = 0; step < likelihoods.length; step += classes) {
    let best = 0
    for (let candidate = 1; candidate < classes; candidate++) {
      if (likelihoods[step + candidate] > likelihoods[step + best]) best = candidate
    }
    if (best && best !== previous) {
      words += known[best - 1] ?? ' '
      sum += likelihoods[step + best]
      count++
    }
    previous = best
  }
  return count && sum / count >= minConfidence ? words.trim() : ''
}

export function inReadingOrder(lines: readonly Line[]): string {
  const rows: Line[][] = []
  for (const line of lines.toSorted((one, other) => one.box.top + one.box.bottom - other.box.top - other.box.bottom)) {
    const row = rows.at(-1)
    const middle = (line.box.top + line.box.bottom) / 2
    if (row && middle < row[0].box.bottom && middle > row[0].box.top && line.box.top < (row[0].box.top + row[0].box.bottom) / 2) row.push(line)
    else rows.push([line])
  }
  return rows
    .map((row) => row.sort((one, other) => one.box.left - other.box.left).map(({ words }) => words).join(' '))
    .join('\n')
}

export function charactersIn(description: string): string[] {
  const list = description.slice(description.indexOf('character_dict:')).split('\n').slice(1)
  return list.flatMap((line) => {
    const value = /^\s*- (.*)$/.exec(line)?.[1]
    if (value === undefined) return []
    if (value.startsWith("'")) return [value.slice(1, -1).replaceAll("''", "'")]
    return [value.startsWith('"') ? (JSON.parse(value) as string) : value]
  })
}

function widthOf(box: Box): number {
  return box.right - box.left
}
