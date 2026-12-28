import { expect, test } from 'vitest'
import { areasOf } from '../../src/main/local/page/areas'

test.each([
  ['a small picture', 640, 480, 0],
  ['an ordinary window', 1280, 800, 0],
  ['a whole screen', 2880, 1800, 6],
  ['a long page', 1280, 5200, 6],
  ['a very long page', 1280, 40_000, 8],
  ['a wide strip', 9000, 700, 8],
  ['a large photo', 6000, 4000, 6]
])('%s is read in the right number of parts', (_name, width, height, count) => {
  expect(areasOf(width, height)).toHaveLength(count)
})

test('the parts cover the whole picture, overlap and stay inside it', () => {
  const [width, height] = [2880, 1800]
  const areas = areasOf(width, height)
  for (const { x, y, width: across, height: down } of areas) {
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(0)
    expect(x + across).toBeLessThanOrEqual(width)
    expect(y + down).toBeLessThanOrEqual(height)
  }
  for (let x = 0; x < width; x += 60) {
    for (let y = 0; y < height; y += 60) {
      expect(areas.some((area) => x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height)).toBe(true)
    }
  }
  expect(areas.reduce((sum, area) => sum + area.width * area.height, 0)).toBeGreaterThan(width * height * 1.2)
})
