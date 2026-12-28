import type { Point, RawPicture, Rect, Size } from '@shared/capture'
import type { HexColor } from '@shared/types'

const PALETTE_GRID = 24
const PALETTE_SIZE = 5
const ALIKE = 40

export interface Pixels extends Size {
  rgba: Uint8ClampedArray<ArrayBuffer>
}

export function toPixels({ width, height, bgra }: RawPicture): Pixels {
  const rgba = new Uint8ClampedArray(width * height * 4)
  const from = new Uint32Array(bgra.buffer, bgra.byteOffset, width * height)
  const to = new Uint32Array(rgba.buffer)
  for (let index = 0; index < from.length; index++) {
    const pixel = from[index]
    to[index] = 0xff000000 | ((pixel & 255) << 16) | (pixel & 0xff00) | ((pixel >>> 16) & 255)
  }
  return { width, height, rgba }
}

const hexOf = (red: number, green: number, blue: number) => `#${[red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('')}` as HexColor

function indexAt({ width, height }: Pixels, { x, y }: Point, screen: Size): number {
  const column = Math.min(width - 1, Math.max(0, Math.floor((x * width) / screen.width)))
  const row = Math.min(height - 1, Math.max(0, Math.floor((y * height) / screen.height)))
  return (row * width + column) * 4
}

export function colorAt(pixels: Pixels, point: Point, screen: Size): HexColor {
  const at = indexAt(pixels, point, screen)
  return hexOf(pixels.rgba[at], pixels.rgba[at + 1], pixels.rgba[at + 2])
}

export function paletteIn(pixels: Pixels, area: Rect, screen: Size): HexColor[] {
  const groups: { red: number; green: number; blue: number; count: number }[] = []
  for (let row = 0; row < PALETTE_GRID; row++) {
    for (let column = 0; column < PALETTE_GRID; column++) {
      const at = indexAt(pixels, { x: area.x + (area.width * (column + 0.5)) / PALETTE_GRID, y: area.y + (area.height * (row + 0.5)) / PALETTE_GRID }, screen)
      const [red, green, blue] = pixels.rgba.subarray(at, at + 3)
      const group = groups.find((other) => Math.hypot(other.red - red, other.green - green, other.blue - blue) < ALIKE)
      if (group) group.count++
      else groups.push({ red, green, blue, count: 1 })
    }
  }
  return groups.sort((a, b) => b.count - a.count).slice(0, PALETTE_SIZE).map(({ red, green, blue }) => hexOf(red, green, blue))
}
