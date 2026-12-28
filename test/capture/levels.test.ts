import { expect, test } from 'vitest'
import { startLevel } from '../../src/renderer/src/capture/levels'

const levels = (...kinds: ('text' | 'icon' | 'button' | 'card' | 'picture' | 'window')[]) => kinds.map((kind) => ({ kind }))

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
