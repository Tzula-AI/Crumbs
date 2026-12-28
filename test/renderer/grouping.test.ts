import { expect, test } from 'vitest'
import { sharedTag, unusedName, without } from '@/app/grouping'

test('a new group is named after the tag most of its things share', () => {
  expect(sharedTag([{ tags: ['poster', 'red'] }, { tags: ['poster'] }, { tags: ['chair'] }])).toBe('Poster')
  expect(sharedTag([{ tags: ['poster'] }, { tags: ['chair'] }, { tags: [] }])).toBe('')
  expect(sharedTag([{ tags: ['poster'] }])).toBe('')
})

test('a suggested name is never one that exists', () => {
  expect(unusedName('Poster', [])).toBe('Poster')
  expect(unusedName('Poster', ['poster', 'Poster 2'])).toBe('Poster 3')
})

test('only the things that are not inside yet are added', () => {
  expect(without([1, 2, 3], (item) => item === 2)).toEqual([1, 3])
})
