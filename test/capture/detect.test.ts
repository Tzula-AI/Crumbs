import { expect, test } from 'vitest'
import type { Rect } from '../../src/shared/capture'
import { boxesAt, detectBoxes, sharedShare } from '../../src/main/capture/detect'

const WIDTH = 800
const HEIGHT = 600

function paper(color: number) {
  const pixels = new Uint32Array(WIDTH * HEIGHT).fill(color)
  const each = ({ x, y, width, height }: Rect, colorAt: (x: number, y: number) => number | null) => {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
      const next = colorAt(column - x, row - y)
      if (next !== null) pixels[row * WIDTH + column] = next
    }
  }
  return {
    pixels,
    fill: (area: Rect, fillColor: number) => each(area, () => fillColor),
    outline: (area: Rect, lineColor: number) => each(area, (x, y) => (x === 0 || y === 0 || x === area.width - 1 || y === area.height - 1 ? lineColor : null)),
    photo: (area: Rect) => each(area, (x, y) => 0xff000000 | ((x * 37 + y * 91) & 255) << 16 | ((x * 11 + y * 53) & 255) << 8 | ((x * y) & 255)),
    word: (area: Rect, ink: number) => each(area, (x, y) => (x % 9 < 2 || (x % 9 < 7 && y % 6 === 0) ? ink : null))
  }
}

const has = (found: Rect[], wanted: Rect, share = 0.85) => found.some((box) => sharedShare(box, wanted) > share)

test('finds a card, its picture, its button and its words, nested from small to large', () => {
  const page = paper(0xffffffff)
  const card = { x: 100, y: 80, width: 320, height: 360 }
  const photo = { x: 120, y: 100, width: 280, height: 180 }
  const button = { x: 120, y: 380, width: 120, height: 40 }
  page.fill(card, 0xfff2f2f2)
  page.photo(photo)
  page.fill(button, 0xff1144cc)
  page.word({ x: 145, y: 393, width: 60, height: 13 }, 0xffffffff)
  page.word({ x: 120, y: 310, width: 200, height: 13 }, 0xff222222)
  const boxes = detectBoxes(page.pixels, WIDTH, HEIGHT)
  for (const wanted of [card, photo, button]) expect(has(boxes, wanted)).toBe(true)
  expect(has(boxes.filter(({ kind }) => kind === 'text'), { x: 120, y: 310, width: 200, height: 13 }, 0.6)).toBe(true)

  const chain = boxesAt(boxes, 200, 150)
  expect(chain[0].kind).toBe('picture')
  expect(has(chain, card)).toBe(true)
  for (let index = 1; index < chain.length; index++) expect(chain[index].width * chain[index].height).toBeGreaterThan(chain[index - 1].width * chain[index - 1].height)
})

test('a hairline border on a page of the same colour still makes a card', () => {
  const page = paper(0xffffffff)
  const card = { x: 300, y: 200, width: 240, height: 160 }
  page.outline(card, 0xffe5e5e5)
  expect(has(boxesAt(detectBoxes(page.pixels, WIDTH, HEIGHT), 400, 280), card)).toBe(true)
})

test('neighbouring cards are never joined', () => {
  const page = paper(0xff101010)
  const cards = [0, 1, 2].map((index) => ({ x: 60 + index * 230, y: 100, width: 214, height: 200 }))
  for (const card of cards) page.fill(card, 0xff242424)
  const boxes = detectBoxes(page.pixels, WIDTH, HEIGHT)
  for (const card of cards) expect(sharedShare(boxesAt(boxes, card.x + 100, card.y + 100)[0], card)).toBeGreaterThan(0.95)
})

test('an empty screen has nothing smaller than itself', () => {
  expect(detectBoxes(paper(0xff336699).pixels, WIDTH, HEIGHT).filter((box) => box.width < WIDTH || box.height < HEIGHT)).toEqual([])
})
