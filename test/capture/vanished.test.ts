import { expect, test } from 'vitest'
import { findVanished } from '../../src/main/capture/vanished'

const WIDTH = 640
const HEIGHT = 480

function screen(paint: (x: number, y: number) => number, light = 1) {
  const bgra = Buffer.alloc(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) bgra.fill(Math.round(paint(x, y) * light), (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4)
  return { width: WIDTH, height: HEIGHT, bgra }
}

const inMenu = (x: number, y: number) => x >= 200 && x < 360 && y >= 100 && y < 260
const words = (x: number, y: number) => x % 6 < 2 && y % 20 < 10
const page = (x: number, y: number) => (y > 300 && words(x, y) ? 40 : 240)
const withMenu = (x: number, y: number) => (inMenu(x, y) ? (words(x, y) ? 220 : 60) : page(x, y))

test('a menu that closed under the dimmed overlay is noticed', () => {
  const after = screen(page, 0.88)
  const found = findVanished(screen(withMenu), after, after, [])
  expect(found && [found.x, found.y].map((value) => Math.round(value / 10) * 10)).toEqual([200, 100])
})

test('an unchanged screen, a playing video and a row that only changes colour are left alone', () => {
  const dimmed = screen(page, 0.88)
  expect(findVanished(screen(page), dimmed, dimmed, [])).toBeNull()
  const video = (turn: number) => (x: number, y: number) => (inMenu(x, y) ? ((x * 7 + y * 13 + turn * 90) % 200) : page(x, y))
  expect(findVanished(screen(video(0)), screen(video(1), 0.88), screen(video(2), 0.88), [])).toBeNull()
  const row = (base: number) => (x: number, y: number) => (inMenu(x, y) ? (words(x, y) ? 20 : base) : page(x, y))
  const settled = screen(row(240), 0.88)
  expect(findVanished(screen(row(170)), settled, settled, [])).toBeNull()
})

test('what Crumbs draws itself does not count', () => {
  const after = screen(page, 0.88)
  expect(findVanished(screen(withMenu), after, after, [{ x: 190, y: 90, width: 180, height: 180 }])).toBeNull()
})
