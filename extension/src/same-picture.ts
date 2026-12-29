import { isSameShape } from './streams/match'

const STEPS = [512, 128, 32]
const EDGE = STEPS.at(-1)!
const FLAT = 2
const CUT_PLACES = [0.5, 0, 1, 0.25, 0.75, 0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9, 0.05, 0.15, 0.35, 0.45, 0.55, 0.65, 0.85, 0.95]
const DIFFERENCE_SHARE = 0.3

export interface Looked {
  width: number
  height: number
  whole: Float32Array
  cuts(shape: { width: number; height: number }): Generator<Float32Array>
}

function small(bitmap: ImageBitmap, from: { x: number; y: number; width: number; height: number }): Float32Array {
  let source: ImageBitmap | OffscreenCanvas = bitmap
  let { x, y, width, height } = from
  for (const edge of STEPS) {
    const canvas = new OffscreenCanvas(edge, edge)
    const pen = canvas.getContext('2d', { willReadFrequently: true })!
    pen.imageSmoothingQuality = 'high'
    pen.fillStyle = '#808080'
    pen.fillRect(0, 0, edge, edge)
    pen.drawImage(source, x, y, width, height, 0, 0, edge, edge)
    source = canvas
    ;[x, y, width, height] = [0, 0, edge, edge]
  }
  const { data } = (source as OffscreenCanvas).getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, EDGE, EDGE)
  return Float32Array.from({ length: EDGE * EDGE * 3 }, (_, index) => data[Math.floor(index / 3) * 4 + (index % 3)])
}

export async function lookAt(blob: Blob): Promise<(Looked & { close(): void }) | null> {
  const bitmap = await createImageBitmap(blob).catch(() => null)
  if (!bitmap) return null
  const { width, height } = bitmap
  return {
    width, height, whole: small(bitmap, { x: 0, y: 0, width, height }), close: () => bitmap.close(),
    * cuts(shape) {
      const scale = Math.min(width / shape.width, height / shape.height)
      const [inWidth, inHeight] = [shape.width * scale, shape.height * scale]
      for (const part of CUT_PLACES) yield small(bitmap, { x: (width - inWidth) * part, y: (height - inHeight) * part, width: inWidth, height: inHeight })
    }
  }
}

export function looksSame(one: Float32Array, other: Float32Array): boolean {
  const mean = one.reduce((sum, value) => sum + value, 0) / one.length
  const contrast = Math.sqrt(one.reduce((sum, value) => sum + (value - mean) ** 2, 0) / one.length)
  const difference = Math.sqrt(one.reduce((sum, value, index) => sum + (value - other[index]) ** 2, 0) / one.length)
  return difference <= FLAT + contrast * DIFFERENCE_SHARE
}

export function isSamePicture(shown: Pick<Looked, 'width' | 'height' | 'whole'>, other: Looked): boolean {
  if (isSameShape(shown, other)) return looksSame(shown.whole, other.whole)
  for (const cut of other.cuts(shown)) if (looksSame(shown.whole, cut)) return true
  return false
}

export async function isMoving(blob: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const text = (from: number, length: number) => String.fromCharCode(...bytes.subarray(from, from + length))
  if (text(0, 3) === 'GIF') {
    let frames = 0
    for (let at = 0; at < bytes.length - 8 && frames < 2; at++) if (bytes[at] === 0x21 && bytes[at + 1] === 0xf9 && bytes[at + 2] === 4 && bytes[at + 7] === 0) frames++
    return frames > 1
  }
  const start = text(0, 200)
  return (start.startsWith('RIFF') && start.includes('ANIM')) || (start.startsWith('\x89PNG') && start.includes('acTL')) || /^.{4}ftypavis/s.test(start)
}
