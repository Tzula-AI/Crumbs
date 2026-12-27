import type { Item, Placement } from '@shared/types'
import { boundsOf } from './geometry'

const PAD = 48
const MAX_SIDE = 8192

async function bitmapOf(src: string): Promise<ImageBitmap | HTMLImageElement> {
  try {
    const response = await fetch(src)
    return await createImageBitmap(await response.blob())
  } catch {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.src = src
    await image.decode()
    return image
  }
}

function wrapText(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number, maxLines: number) {
  let line = '', lines = 0
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (context.measureText(next).width > width && line) {
      context.fillText(line, x, y + lines * lineHeight)
      line = word
      if (++lines >= maxLines) return
    } else line = next
  }
  context.fillText(line, x, y + lines * lineHeight)
}

export async function drawBoard(placements: Placement[], items: Map<string, Item>): Promise<Uint8Array> {
  const bounds = boundsOf(placements) ?? { x: 0, y: 0, w: 600, h: 400 }
  const scale = Math.min(2, MAX_SIDE / (Math.max(bounds.w, bounds.h) + PAD * 2))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((bounds.w + PAD * 2) * scale)
  canvas.height = Math.round((bounds.h + PAD * 2) * scale)
  const context = canvas.getContext('2d')!
  const theme = getComputedStyle(document.documentElement)
  context.fillStyle = theme.getPropertyValue('--background')
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.scale(scale, scale)
  context.translate(PAD - bounds.x, PAD - bounds.y)

  for (const place of [...placements].sort((a, b) => a.z - b.z)) {
    const item = items.get(place.itemId)
    if (!item) continue
    context.save()
    context.beginPath()
    context.roundRect(place.x, place.y, place.w, place.h, 14)
    context.clip()
    if (item.image) {
      context.drawImage(await bitmapOf(item.image), place.x, place.y, place.w, place.h)
    } else {
      context.fillStyle = theme.getPropertyValue('--surface-muted')
      context.fillRect(place.x, place.y, place.w, place.h)
      context.fillStyle = theme.getPropertyValue('--foreground')
      context.font = `400 ${Math.max(12, place.w / 16)}px ${theme.getPropertyValue('--font-body')}`
      context.textBaseline = 'top'
      const size = Math.max(12, place.w / 16)
      wrapText(context, item.type === 'note' ? item.note || item.title : item.title, place.x + size, place.y + size, place.w - size * 2, size * 1.4, Math.floor((place.h - size * 2) / (size * 1.4)))
    }
    context.restore()
  }

  const { promise, resolve, reject } = Promise.withResolvers<Blob>()
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The board is too large to draw as one picture. Remove a few items and try again.')), 'image/png')
  return new Uint8Array(await (await promise).arrayBuffer())
}
