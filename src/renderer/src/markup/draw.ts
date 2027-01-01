import type { ItemComment, Mark } from '@shared/marks'
import { inPaintOrder, LINE_HEIGHT, numbersOf, shapesOf, styleFor, type Shape } from './shapes'
import { breakLines, measureAt, useMarkFont } from './words'

const PROFILE_WITHIN_BYTES = 256 * 1024
const COLOR_PROFILES = /iCCP|cICP|ICC_PROFILE|ICCP/
const LARGE_PX = 4_000_000
const LARGE_JPEG_QUALITY = 0.95
const LIST_WIDTH = 24
const PAPER = '#ffffff'
const WORDS = '#1c1c1e'

export interface OriginalPicture {
  bytes: Uint8Array
  mime: string
}

function draw(pen: CanvasRenderingContext2D, shape: Shape): void {
  if ('path' in shape) {
    const path = new Path2D(shape.path)
    pen.globalAlpha = shape.opacity ?? 1
    if (shape.fill) {
      pen.fillStyle = shape.fill
      pen.fill(path)
    }
    if (shape.stroke) {
      pen.strokeStyle = shape.stroke
      pen.lineWidth = shape.line!
      pen.stroke(path)
    }
    pen.globalAlpha = 1
    return
  }
  useMarkFont(pen, shape.size)
  pen.textAlign = shape.isCentered ? 'center' : 'left'
  if (shape.halo) {
    pen.strokeStyle = shape.halo
    pen.lineWidth = shape.size * 0.16
    pen.strokeText(shape.words, shape.x, shape.y)
  }
  pen.fillStyle = shape.fill
  pen.fillText(shape.words, shape.x, shape.y)
}

function paper(width: number, height: number, colorSpace: PredefinedColorSpace) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const pen = canvas.getContext('2d', { colorSpace })!
  pen.lineCap = 'round'
  pen.lineJoin = 'round'
  return { canvas, pen }
}

async function encoded(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  const { promise, resolve } = Promise.withResolvers<Blob | null>()
  canvas.toBlob(resolve, type, canvas.width * canvas.height > LARGE_PX ? LARGE_JPEG_QUALITY : 1)
  const picture = await promise
  canvas.width = canvas.height = 0
  if (!picture) throw new Error('This picture is too large to draw.')
  return picture
}

const spaceOf = (bytes: Uint8Array): PredefinedColorSpace =>
  COLOR_PROFILES.test(new TextDecoder('latin1').decode(bytes.subarray(0, PROFILE_WITHIN_BYTES))) ? 'display-p3' : 'srgb'

export async function drawFinished(image: HTMLImageElement, { bytes, mime }: OriginalPicture, marks: readonly Mark[]): Promise<Uint8Array> {
  const { canvas, pen } = paper(image.naturalWidth, image.naturalHeight, spaceOf(bytes))
  pen.drawImage(image, 0, 0)
  const numbers = numbersOf(marks)
  for (const mark of inPaintOrder(marks)) for (const shape of shapesOf(mark, numbers.get(mark.id))) draw(pen, shape)
  const picture = await encoded(canvas, mime === 'image/jpeg' ? mime : 'image/png')
  return new Uint8Array(await picture.arrayBuffer())
}

export async function copyWithComments(id: string, address: string, comments: readonly ItemComment[]): Promise<void> {
  const bytes = new Uint8Array(await (await fetch(address)).arrayBuffer())
  const picture = await createImageBitmap(new Blob([bytes]))
  const { pin } = styleFor(picture)
  const size = pin * 1.15
  const gap = pin * 1.5
  const width = Math.max(picture.width, Math.round(size * LIST_WIDTH))
  const left = gap + pin * 2 + pin * 0.8
  const measure = measureAt(size)
  let bottom = picture.height + gap
  const rows = comments.map(({ number, color, text }) => {
    const top = bottom
    const lines = breakLines(text, width - left - gap, measure)
    bottom += Math.max(pin * 2, lines.length * size * LINE_HEIGHT) + pin * 0.8
    return { number, color, lines, top }
  })
  const { canvas, pen } = paper(width, Math.round(bottom + gap - pin * 0.8), spaceOf(bytes))
  pen.fillStyle = PAPER
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(picture, 0, 0)
  for (const { number, color, lines, top } of rows) {
    for (const shape of shapesOf({ id: '', kind: 'comment', color, at: { x: gap + pin, y: top + pin }, text: '', size: pin }, number)) draw(pen, shape)
    lines.forEach((words, index) => draw(pen, { words, x: left, y: top + pin + size * (0.36 + index * LINE_HEIGHT), size, fill: WORDS }))
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': await encoded(canvas, 'image/png') })])
  await window.crumbs.rememberCopied(id, comments[0].page)
}
