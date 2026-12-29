import { expect, test } from 'vitest'
import { isMoving, looksSame } from '../../extension/src/same-picture'

const slope = (change: (value: number, index: number) => number = (value) => value) => Float32Array.from({ length: 3072 }, (_, index) => change((index / 3072) * 255, index))

test('small differences of size and format are the same picture, another picture is not', () => {
  expect(looksSame(slope(), slope((value, index) => value + (index % 2 ? 6 : -6)))).toBe(true)
  expect(looksSame(slope(), slope((value) => 255 - value))).toBe(false)
  expect(looksSame(slope(), slope((value) => value * 0.4))).toBe(false)
})

test('two nearly plain pictures with other details are told apart', () => {
  const white = (from: number) => slope((_, index) => (index >= from && index < from + 60 ? 0 : 255))
  expect(looksSame(white(100), white(100))).toBe(true)
  expect(looksSame(white(100), white(2000))).toBe(false)
})

test('moving pictures are known by their file', async () => {
  const file = (...parts: (string | number[])[]) => new Blob(parts.map((part) => (typeof part === 'string' ? Uint8Array.from(part, (letter) => letter.charCodeAt(0)) : new Uint8Array(part))))
  const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0]
  const answers = await Promise.all([file('GIF89a', frame, frame, '........'), file('GIF89a', frame, '........'), file('RIFF....WEBPVP8X....ANIM'), file('RIFF....WEBPVP8 '), file('\x89PNG....acTL'), file('\x89PNG....IDAT'), file('....ftypavis'), file('....ftypavif')].map(isMoving))
  expect(answers).toEqual([true, false, true, false, true, false, true, false])
})
