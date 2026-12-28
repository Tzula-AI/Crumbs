import { afterEach, expect, test } from 'vitest'
import { selection } from '@/app/selection'
import { boxBetween, scrollStep, touched } from '@/library/marquee'

afterEach(() => selection.clear())

test('a dragged area holds what it touches, whichever way it is drawn', () => {
  const boxes = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 116, y: 0, w: 100, h: 60 }, { x: 0, y: 116, w: 100, h: 100 }]
  expect(touched(boxes, boxBetween({ x: 108, y: 108 }, { x: 90, y: 90 }))).toEqual([0])
  expect(touched(boxes, boxBetween({ x: 90, y: 50 }, { x: 130, y: 120 }))).toEqual([0, 1, 2])
  expect(touched(boxes, boxBetween({ x: 101, y: 61 }, { x: 110, y: 110 }))).toEqual([])
})

test('dragging near an edge scrolls, faster further out, and stays still in the middle', () => {
  expect(scrollStep(400, 0, 800)).toBe(0)
  expect(scrollStep(790, 0, 800)).toBeGreaterThan(scrollStep(760, 0, 800))
  expect(scrollStep(10, 0, 800)).toBeLessThan(0)
  expect(scrollStep(5000, 0, 800)).toBe(scrollStep(900, 0, 800))
})

test('picking one at a time adds only that one and leaves the rest as they were', () => {
  for (const id of ['a', 'e', 'c', 'e']) selection.toggle(id)
  expect(selection.ids()).toEqual(['a', 'c'])
})
