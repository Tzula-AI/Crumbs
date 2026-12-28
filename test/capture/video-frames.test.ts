import { expect, test } from 'vitest'
import type { Rect } from '../../src/shared/capture'
import { detectBoxes } from '../../src/main/capture/detect'
import { findMovement } from '../../src/main/capture/movement'
import { findVideos } from '../../src/main/capture/video-frames'

const WIDTH = 960
const HEIGHT = 700
const player = { x: 240, y: 90, width: 440, height: 520 }

type Paint = (x: number, y: number, turn: number) => number
const isIn = ({ x, y, width, height }: Rect, atX: number, atY: number) => atX >= x && atX < x + width && atY >= y && atY < y + height

function videosOn(paint: Paint): Rect[] {
  const shots = [0, 1, 2].map((turn) => {
    const bgra = Buffer.alloc(WIDTH * HEIGHT * 4, 255)
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) bgra.fill(paint(x, y, turn), (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)
    return { width: WIDTH, height: HEIGHT, bgra }
  }) as [Pick<Rect, 'width' | 'height'> & { bgra: Buffer }, never, never]
  const pixels = new Uint32Array(new Uint8Array(shots[0].bgra).buffer)
  return findVideos(shots[0], detectBoxes(pixels, WIDTH, HEIGHT), findMovement(shots))
}

const loader = (x: number, y: number, turn: number) => (y % 50 < 26 && x > 330 && x < 600 && y > 200 && y < 560 ? ((x + turn * 5) % 14 < 7 ? 210 : 45) : 45)

test('a window inside a video gives way to the whole video', () => {
  const terminal = { x: 264, y: 150, width: 416, height: 460 }
  const titleBar = { x: 264, y: 114, width: 416, height: 36 }
  const [found, ...others] = videosOn((x, y, turn) => {
    if (isIn(terminal, x, y)) return loader(x, y, turn)
    if (isIn(titleBar, x, y)) return x % 40 < 14 && y > 126 && y < 138 ? 190 : 62
    return isIn(player, x, y) ? 215 - Math.floor((x + y) / 20) : 0
  })
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(found[side] - player[side])).toBeLessThanOrEqual(3)
  expect(others).toEqual([])
})

test('a video that fills the top of a white card leaves its caption out', () => {
  const card = { x: 200, y: 60, width: 520, height: 500 }
  const video = { x: 200, y: 60, width: 520, height: 300 }
  const [found] = videosOn((x, y, turn) => {
    if (isIn(video, x, y)) return Math.round(110 + 60 * Math.sin((x + turn * 9) / 7) + 40 * Math.cos((y - turn * 6) / 9))
    if (isIn(card, x, y)) return y > 390 && y < 402 && x > 220 && x < 600 && x % 9 < 3 ? 20 : 255
    return 228
  })
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(found[side] - video[side])).toBeLessThanOrEqual(3)
})

test('a spinner on a still card is not a video', () => {
  const spinner = { x: 440, y: 330, width: 44, height: 44 }
  expect(videosOn((x, y, turn) => (isIn(spinner, x, y) ? ((x * 3 + y * 5 + turn * 40) % 120) : isIn(player, x, y) ? 240 : 255))).toEqual([])
})

test('the outline and label of Crumbs appearing above a video do not stretch it', () => {
  const video = { x: 300, y: 204, width: 480, height: 270 }
  const label = { x: 300, y: 150, width: 480, height: 50 }
  const all = videosOn((x, y, turn) => {
    if (isIn(video, x, y)) return Math.round(110 + 60 * Math.sin((x + turn * 9) / 7) + 40 * Math.cos((y - turn * 6) / 9))
    return turn > 0 && isIn(label, x, y) ? (x * 7 + y * 3 + turn * 60) % 200 : 236
  })
  expect(all.length).toBeGreaterThan(0)
  for (const found of all) for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(found[side] - video[side])).toBeLessThanOrEqual(3)
})
