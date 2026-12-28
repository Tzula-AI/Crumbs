import { expect, test } from 'vitest'
import type { HexColor, Item } from '@shared/types'
import { looksLikePractice, PRACTICE } from '@/tutorial/practice'

const saved = (width: number, height: number, colorsByDominance: string[]) =>
  ({ type: 'image', width, height, colorsByDominance: colorsByDominance as HexColor[] }) as Item

test('a capture of the practice picture is recognised, also a few pixels off', () => {
  expect(looksLikePractice(saved(482, 319, PRACTICE.colors))).toBe(true)
})

test('an own picture with warm colours keeps its name', () => {
  expect(looksLikePractice(saved(700, 420, PRACTICE.colors))).toBe(false)
  expect(looksLikePractice(saved(480, 320, ['#ff7b54', '#ffb26b', '#0b0b0d', '#aabbee']))).toBe(false)
})
