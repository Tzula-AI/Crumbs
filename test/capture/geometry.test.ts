import { expect, test } from 'vitest'
import { contains, intersection, keepInside, placeOutside, rectAround, toPixels } from '../../src/main/geometry'

const left = { x: -1440, y: 0, width: 1440, height: 900 }

test('a panel opened from a button at the screen edge stays fully on that screen', () => {
  const rect = keepInside(rectAround({ x: -20, y: 880 }, 480, 264), left)
  expect(rect).toEqual({ x: -480, y: 636, width: 480, height: 264 })
})

test('neighbouring screens never both claim the shared edge', () => {
  const right = { x: 0, y: 0, width: 1440, height: 900 }
  expect([contains(left, { x: 0, y: 10 }), contains(right, { x: 0, y: 10 })]).toEqual([false, true])
})

test('an area on a dense screen covers exactly the pixels under it', () => {
  expect(toPixels({ x: 10, y: 20, width: 100, height: 50 }, 2, { width: 2880, height: 1800 })).toEqual({ x: 20, y: 40, width: 200, height: 100 })
  expect(toPixels({ x: 10.4, y: 0, width: 5, height: 5 }, 1, { width: 100, height: 100 })).toEqual({ x: 10, y: 0, width: 5, height: 5 })
  expect(toPixels({ x: 95, y: -5, width: 20, height: 20 }, 1, { width: 100, height: 100 })).toEqual({ x: 95, y: 0, width: 5, height: 15 })
})

test('the recorder control never covers what is being recorded', () => {
  const screen = { x: 0, y: 0, width: 1440, height: 900 }
  const size = { width: 260, height: 64 }
  const regions = [
    { x: 500, y: 300, width: 400, height: 200 }, { x: 0, y: 700, width: 1440, height: 200 },
    { x: 200, y: 0, width: 600, height: 900 }, { x: 0, y: 0, width: 30, height: 30 }
  ]
  for (const region of regions) {
    const place = placeOutside(region, size, 4, screen)
    expect(place && intersection(place, region)).toBeNull()
    expect(place).not.toBeNull()
  }
  expect(placeOutside(screen, size, 4, screen)).toBeNull()
})
