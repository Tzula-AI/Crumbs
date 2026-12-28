import { expect, test } from 'vitest'
import { largestFirst } from '../../extension/src/larger'

test('sites that show a smaller picture are asked for the full one first', () => {
  const first = (address: string) => largestFirst(address)[0]
  expect(first('https://pbs.twimg.com/media/AbC?format=jpg&name=small')).toBe('https://pbs.twimg.com/media/AbC?format=jpg&name=orig')
  expect(first('https://pbs.twimg.com/profile_images/1/face_normal.jpg')).toBe('https://pbs.twimg.com/profile_images/1/face.jpg')
  expect(first('https://i.pinimg.com/236x/ab/cd/ef/x.jpg')).toBe('https://i.pinimg.com/originals/ab/cd/ef/x.jpg')
  expect(first('https://preview.redd.it/a-red-chair-v0-abc123.png?width=640&s=1')).toBe('https://i.redd.it/abc123.png')
  expect(first('https://lh3.googleusercontent.com/abc=w400-h300')).toBe('https://lh3.googleusercontent.com/abc=s0')
  expect(first('https://i.ytimg.com/vi/abc/hq720.jpg?sqp=1')).toBe('https://i.ytimg.com/vi/abc/maxresdefault.jpg')
})

test('the picture as shown stays the way back, and other addresses are left alone', () => {
  const shown = 'https://pbs.twimg.com/media/AbC?format=jpg&name=small'
  expect(largestFirst(shown).at(-1)).toBe(shown)
  for (const address of ['https://example.com/a.png', 'https://i.pinimg.com/originals/ab/x.jpg', 'data:image/png;base64,AA', 'blob:https://x.com/1', '']) expect(largestFirst(address)).toEqual([address])
})
