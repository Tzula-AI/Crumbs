import type { Item, Placement } from '@shared/types'
import { clock } from '@/ui/format'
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
    const muted = theme.getPropertyValue('--surface-muted'), ink = theme.getPropertyValue('--foreground'), quiet = theme.getPropertyValue('--text-secondary')
    const font = (size: number, weight = 400) => `${weight} ${size}px ${theme.getPropertyValue('--font-body')}`
    const unit = place.w / 100
    context.textBaseline = 'top'
    if (item.type === 'sound') {
      const waveHeight = place.h - 13 * unit
      context.fillStyle = muted
      context.beginPath()
      context.roundRect(place.x, place.y, place.w, waveHeight, 14)
      context.fill()
      context.fillStyle = ink
      const bars = item.waveform.length ? item.waveform : [0.06]
      const left = place.x + 5 * unit, span = place.w - 10 * unit, tall = waveHeight - 14 * unit, step = span / bars.length
      bars.forEach((level, index) => {
        const height = Math.max(2, level * tall)
        context.fillRect(left + index * step, place.y + (waveHeight - height) / 2, step * 0.66, height)
      })
      context.font = font(4.2 * unit, 500)
      context.fillText(item.title, place.x + unit, place.y + waveHeight + 1.6 * unit, place.w - 2 * unit)
      context.fillStyle = quiet
      context.font = font(4.2 * unit)
      context.fillText(clock(item.durationMs), place.x + unit, place.y + waveHeight + 7.2 * unit)
    } else if (item.type === 'music' && item.image) {
      context.beginPath()
      context.roundRect(place.x, place.y, place.w, Math.min(place.w, place.h), 14)
      context.clip()
      context.drawImage(await bitmapOf(item.image), place.x, place.y, place.w, place.w)
      context.restore()
      context.save()
      context.fillStyle = ink
      context.font = font(6.4 * unit, 500)
      context.fillText(item.title, place.x + unit, place.y + place.w + 3 * unit, place.w - 2 * unit)
      context.fillStyle = quiet
      context.font = font(6.4 * unit)
      context.fillText(item.artist, place.x + unit, place.y + place.w + 11.5 * unit, place.w - 2 * unit)
    } else {
      context.beginPath()
      context.roundRect(place.x, place.y, place.w, place.h, 14)
      context.clip()
      if (item.image && item.width > 0 && item.width < place.w && item.height <= place.h) {
        context.fillStyle = muted
        context.fillRect(place.x, place.y, place.w, place.h)
        context.drawImage(await bitmapOf(item.image), place.x + (place.w - item.width) / 2, place.y + (place.h - item.height) / 2, item.width, item.height)
      } else if (item.image) {
        context.drawImage(await bitmapOf(item.image), place.x, place.y, place.w, place.h)
      } else {
        context.fillStyle = muted
        context.fillRect(place.x, place.y, place.w, place.h)
        context.fillStyle = ink
        const size = Math.max(12, place.w / 16)
        context.font = font(size)
        wrapText(context, item.type === 'note' ? item.note || item.title : item.title, place.x + size, place.y + size, place.w - size * 2, size * 1.4, Math.floor((place.h - size * 2) / (size * 1.4)))
      }
    }
    context.restore()
  }

  const { promise, resolve, reject } = Promise.withResolvers<Blob>()
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The board is too large to draw as one picture. Remove a few items and try again.')), 'image/png')
  return new Uint8Array(await (await promise).arrayBuffer())
}
