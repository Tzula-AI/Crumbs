import { isSameShape } from './streams/match'

const STEPS = [512, 128, 32]
const EDGE = STEPS.at(-1)!
const FLAT = 2
const DIFFERENCE_SHARE = 0.3

export interface Looked {
  width: number
  height: number
  whole: Float32Array
  cut(shape: { width: number; height: number }): Float32Array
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
    cut(shape) {
      const scale = Math.min(width / shape.width, height / shape.height)
      const [inWidth, inHeight] = [shape.width * scale, shape.height * scale]
      return small(bitmap, { x: (width - inWidth) / 2, y: (height - inHeight) / 2, width: inWidth, height: inHeight })
    }
  }
}

export function looksSame(one: Float32Array, other: Float32Array): boolean {
  const mean = one.reduce((sum, value) => sum + value, 0) / one.length
  const contrast = Math.sqrt(one.reduce((sum, value) => sum + (value - mean) ** 2, 0) / one.length)
  const difference = Math.sqrt(one.reduce((sum, value, index) => sum + (value - other[index]) ** 2, 0) / one.length)
  return difference <= FLAT + contrast * DIFFERENCE_SHARE
}

export const isSamePicture = (shown: Pick<Looked, 'width' | 'height' | 'whole'>, other: Looked) => looksSame(shown.whole, isSameShape(shown, other) ? other.whole : other.cut(shown))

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
