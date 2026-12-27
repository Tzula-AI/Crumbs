import { expect, test } from 'vitest'
import { declaredSize } from '../src/main/image-header'

const padded = (...bytes: number[]) => Uint8Array.from([...bytes, ...Array(40).fill(0)])
const text = (value: string) => [...value].map((char) => char.charCodeAt(0))

test('reads the size a PNG claims before decoding it', () => {
  expect(declaredSize(padded(0x89, ...text('PNG'), 13, 10, 26, 10, 0, 0, 0, 13, ...text('IHDR'), 0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20))).toEqual({ width: 20000, height: 20000 })
})

test('skips JPEG metadata to find the frame', () => {
  const metadata = [0xff, 0xe1, 0, 6, 1, 2, 3, 4]
  const frame = [0xff, 0xc2, 0, 17, 8, 0x01, 0x00, 0x02, 0x00]
  expect(declaredSize(padded(0xff, 0xd8, ...metadata, ...frame))).toEqual({ width: 512, height: 256 })
})

test('reads extended WebP', () => {
  expect(declaredSize(padded(...text('RIFF'), 0, 0, 0, 0, ...text('WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 0xff, 0x03, 0, 0xff, 0x01, 0))).toEqual({ width: 1024, height: 512 })
})

test('gives up on damaged files', () => {
  expect(declaredSize(padded(0xff, 0xd8, 0, 0))).toBeNull()
  expect(declaredSize(new Uint8Array(3))).toBeNull()
})
