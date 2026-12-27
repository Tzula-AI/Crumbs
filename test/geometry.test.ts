import { expect, test } from 'vitest'
import { contains, keepInside, rectAround } from '../src/main/geometry'

const left = { x: -1440, y: 0, width: 1440, height: 900 }

test('a panel opened from a button at the screen edge stays fully on that screen', () => {
  const rect = keepInside(rectAround({ x: -20, y: 880 }, 480, 264), left)
  expect(rect).toEqual({ x: -480, y: 636, width: 480, height: 264 })
})

test('neighbouring screens never both claim the shared edge', () => {
  const right = { x: 0, y: 0, width: 1440, height: 900 }
  expect([contains(left, { x: 0, y: 10 }), contains(right, { x: 0, y: 10 })]).toEqual([false, true])
})
