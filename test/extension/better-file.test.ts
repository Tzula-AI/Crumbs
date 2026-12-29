import { expect, test } from 'vitest'
import { largestSame } from '../../extension/src/better-file'

const file = (address: string, more = {}) => ({ address, duration: 30, width: 640, height: 360, hasSound: true, ...more })

test('a larger file is taken only when length, shape and sound say it is the same video', () => {
  const large = file('large', { width: 1920, height: 1080, duration: 30.2 })
  expect(largestSame(file('now'), [file('middle', { width: 1280, height: 720 }), large])).toBe('large')
  for (const other of [{ ...large, duration: 31 }, { ...large, width: 1080, height: 1920 }, { ...large, hasSound: false }, file('same')]) expect(largestSame(file('now'), [other])).toBe('now')
  const original = file('original', { width: 1920, height: 1080, isOriginal: true })
  expect(largestSame(file('now'), [original, large])).toBe('original')
  expect(largestSame(file('now'), [large, original])).toBe('original')
})
