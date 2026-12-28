import { expect, test } from 'vitest'
import { startLevel } from '../../src/renderer/src/capture/levels'

const levels = (...kinds: ('text' | 'icon' | 'button' | 'card' | 'picture' | 'video' | 'window')[]) => kinds.map((kind) => ({ id: `detected:${kind}`, kind }))

test('pointing at the label of a button takes the button', () => {
  expect(startLevel(levels('text', 'button', 'card', 'window'))).toBe(1)
  expect(startLevel(levels('icon', 'text', 'button', 'window'))).toBe(2)
})

test('words in a card, and everything else, start at the smallest part', () => {
  expect(startLevel(levels('text', 'card', 'window'))).toBe(0)
  expect(startLevel(levels('picture', 'button'))).toBe(0)
  expect(startLevel(levels('text'))).toBe(0)
  expect(startLevel([])).toBe(0)
})

test('anything inside a video that was seen moving takes the video, but a page that knows its parts is trusted', () => {
  expect(startLevel(levels('text', 'card', 'video', 'window'))).toBe(2)
  expect(startLevel([{ id: 'web:1', kind: 'button' }, { id: 'web:2', kind: 'video' }])).toBe(0)
})
