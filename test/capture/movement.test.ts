import { expect, test } from 'vitest'
import { findMovement } from '../../src/main/capture/movement'

const WIDTH = 960
const HEIGHT = 600
const player = { x: 200, y: 100, width: 480, height: 270 }

function screen(paint: (x: number, y: number) => number, light: (x: number, y: number) => number = () => 1) {
  const bgra = Buffer.alloc(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) bgra.fill(Math.round(paint(x, y) * light(x, y)), (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4)
  return { width: WIDTH, height: HEIGHT, bgra }
}

const inPlayer = (x: number, y: number) => x >= player.x && x < player.x + player.width && y >= player.y && y < player.y + player.height
const photo = (x: number, y: number) => 120 + 80 * Math.sin(x / 9) * Math.cos(y / 11)
const personAt = (left: number) => (x: number, y: number) => (inPlayer(x, y) && x > left && x < left + 90 && y > 180 ? 30 + ((x - left) * 5) % 60 : photo(x, y))

test('a person moving in a player is movement, there and nowhere else', () => {
  const movement = findMovement([screen(personAt(300)), screen(personAt(325)), screen(personAt(350))])
  expect(movement.isIn(player)).toBe(true)
  expect(movement.isIn({ x: 0, y: 400, width: 400, height: 190 })).toBe(false)
})

test('a still picture is not movement, whether the overlay dims it or lifts it out', () => {
  const dimmed = screen(photo, () => 0.88)
  const lifted = screen(photo, (x, y) => (inPlayer(x, y) ? 1 : 0.88))
  expect(findMovement([screen(photo), dimmed, lifted]).isIn(player)).toBe(false)
})

test('the toolbar over a picture and a page that comes to rest do not make a video', () => {
  const underBar = screen((x, y) => (y > 280 && y < 350 && x > 100 && x < 860 ? (x % 30 < 12 ? 230 : 25) : photo(x, y)))
  expect(findMovement([screen(photo), underBar, underBar]).isIn(player)).toBe(false)
  const rested = screen(photo)
  expect(findMovement([screen((x, y) => photo(x, y + 40)), rested, rested]).isIn(player)).toBe(false)
})

test('an outline that glides over a picture does not make a video', () => {
  const outlined = screen((x, y) => (inPlayer(x, y) && ((x >= 430 && x < 435) || (y >= 210 && y < 215)) ? 255 : photo(x, y)))
  expect(findMovement([screen(photo), outlined, screen(photo)]).isIn(player)).toBe(false)
})

test('a loop that is back at its start is still a video', () => {
  const elsewhere = screen((x, y) => (inPlayer(x, y) ? 120 + 80 * Math.sin(y / 5) * Math.cos(x / 23) : photo(x, y)))
  expect(findMovement([screen(photo), elsewhere, screen(photo)]).isIn(player)).toBe(true)
})

test('a screen that changed its size is left alone', () => {
  const small = { width: 100, height: 100, bgra: Buffer.alloc(40_000) }
  expect(findMovement([screen(photo), small, small]).isIn(player)).toBe(false)
})
