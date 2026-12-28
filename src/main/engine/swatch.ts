import { crc32, deflateSync } from 'node:zlib'
import type { HexColor } from '@shared/types'

export const maxSwatchColors = 12
const width = 480
const height = 360
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function drawSwatch(colors: readonly HexColor[]): { bytes: Uint8Array; width: number; height: number } {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 3, 0, 0, 0], 8)

  const row = new Uint8Array(1 + width)
  for (let x = 0; x < width; x++) row[1 + x] = Math.floor((x * colors.length) / width)
  const rows = new Uint8Array(row.length * height)
  for (let y = 0; y < height; y++) rows.set(row, y * row.length)

  const palette = Buffer.from(colors.map((color) => color.slice(1)).join(''), 'hex')
  const chunks = [chunk('IHDR', header), chunk('PLTE', palette), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]
  return { bytes: Buffer.concat([signature, ...chunks]), width, height }
}

function chunk(name: string, data: Uint8Array): Buffer {
  const whole = Buffer.alloc(data.length + 12)
  whole.writeUInt32BE(data.length, 0)
  whole.write(name, 4, 'latin1')
  whole.set(data, 8)
  whole.writeUInt32BE(crc32(whole.subarray(4, 8 + data.length)), 8 + data.length)
  return whole
}
