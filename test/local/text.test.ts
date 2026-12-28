import { expect, test } from 'vitest'
import { charactersIn, inReadingOrder, readSteps, textBoxes } from '../../src/main/local/page/text'

test('touching likely pixels become one grown box, faint and tiny spots are left out', () => {
  const width = 40
  const likelihood = new Float32Array(width * 20)
  const fill = (left: number, top: number, right: number, bottom: number, value: number) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) likelihood[y * width + x] = value
  }
  fill(4, 4, 24, 8, 0.9)
  fill(30, 4, 38, 8, 0.4)
  fill(10, 14, 12, 16, 0.9)
  const boxes = textBoxes(likelihood, width, 20)
  expect(boxes).toHaveLength(1)
  expect(boxes[0].left).toBeCloseTo(1.5)
  expect(boxes[0].right).toBeCloseTo(26.5)
  expect(boxes[0].top).toBeCloseTo(1.5)
  expect(boxes[0].bottom).toBeCloseTo(10.5)
})

test('repeated steps are one letter, a gap allows a double one, and unsure lines are dropped', () => {
  const known = ['a', 'l']
  const steps = (picks: number[], sure = 0.9) =>
    Float32Array.from(picks.flatMap((pick) => [0, 1, 2, 3].map((candidate) => (candidate === pick ? sure : 0.01))))
  expect(readSteps(steps([1, 1, 0, 2, 2, 0, 2, 3, 1]), 4, known)).toBe('all a')
  expect(readSteps(steps([1, 2, 2], 0.4), 4, known)).toBe('')
  expect(readSteps(steps([0, 0]), 4, known)).toBe('')
})

test('lines are read from top to bottom, and from left to right within a row', () => {
  const line = (words: string, left: number, top: number, height = 20) => ({ words, box: { left, top, right: left + 50, bottom: top + height } })
  expect(inReadingOrder([line('world', 100, 12), line('below', 0, 40), line('Hello', 0, 10)])).toBe('Hello world\nbelow')
})

test('the character list keeps quotes, dashes and numbers as they are', () => {
  const description = "PostProcess:\n  name: CTCLabelDecode\n  character_dict:\n  - '0'\n  - a\n  - ''''\n  - '-'\n  - \"\\\"\"\n  - é\n"
  expect(charactersIn(description)).toEqual(['0', 'a', "'", '-', '"', 'é'])
})
