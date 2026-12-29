import { expect, test } from 'vitest'
import { largerFirst, videoOriginals } from '../../extension/src/larger'

const first = (address: string) => largerFirst([address])[0]?.address

test('sites that show a smaller picture are asked for the full one first', () => {
  expect(first('https://pbs.twimg.com/media/AbC?format=jpg&name=small')).toBe('https://pbs.twimg.com/media/AbC?format=jpg&name=orig')
  expect(first('https://pbs.twimg.com/profile_images/1/face_normal.jpg')).toBe('https://pbs.twimg.com/profile_images/1/face.jpg')
  expect(first('https://i.pinimg.com/236x/ab/cd/ef/x.jpg')).toBe('https://i.pinimg.com/originals/ab/cd/ef/x.jpg')
  expect(first('https://preview.redd.it/a-red-chair-v0-abc123.png?width=640&s=1')).toBe('https://i.redd.it/abc123.png')
  expect(first('https://lh3.googleusercontent.com/abc=w400-h300')).toBe('https://lh3.googleusercontent.com/abc=s0')
  expect(first('https://i.ytimg.com/vi/abc/hq720.jpg?sqp=1')).toBe('https://i.ytimg.com/vi/abc/maxresdefault.jpg')
})

test('sites for designers give their full picture', () => {
  const wiki = 'https://upload.wikimedia.org/wikipedia/commons'
  expect(first(`${wiki}/thumb/4/46/A_Meat_Stall.jpg/1280px-A_Meat_Stall.jpg`)).toBe(`${wiki}/4/46/A_Meat_Stall.jpg`)
  expect(first('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/80/Logo.svg/40px-Logo.svg.png?utm_source=x')).toBe(`${wiki}/8/80/Logo.svg`)
  expect(first('https://mir-s3-cdn-cf.behance.net/project_modules/1400_webp/7f.6b.png')).toBe('https://mir-s3-cdn-cf.behance.net/project_modules/source/7f.6b.png')
  const arena = (what: object) => `https://images.are.na/${btoa(JSON.stringify(what))}?bc=0`
  expect(first(arena({ bucket: 'arena_images', key: '3235876/original_76ead3.png', edits: {} }))).toBe('https://d2w9rnfcy7mm78.cloudfront.net/3235876/original_76ead3.png')
  for (const what of [{ bucket: 'other', key: '1/original_a.png' }, { bucket: 'arena_images', key: '../secret' }]) expect(largerFirst([arena(what)])).toHaveLength(1)
})

test('a smaller Wikimedia film and its poster lead to the original film', () => {
  const film = 'https://upload.wikimedia.org/wikipedia/commons/7/7c/Film.webm'
  expect(videoOriginals('https://upload.wikimedia.org/wikipedia/commons/transcoded/7/7c/Film.webm/Film.webm.480p.vp9.webm')).toEqual([film])
  expect(videoOriginals('https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/Film.webm/960px--Film.webm.jpg?utm=1')).toEqual([film])
  expect(videoOriginals('https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/Photo.jpg/960px-Photo.jpg')).toEqual([])
})

test('an address is also asked for without its resizing', () => {
  expect(first('https://cdn.example/a.jpg?resize=500x&vertical=center')).toBe('https://cdn.example/a.jpg')
  expect(first('https://cdn.example/a?id=7&w=400&q=60')).toBe('https://cdn.example/a?id=7')
  expect(first('https://site.example/_next/image?url=%2Fart%2Fa.png&w=640&q=75')).toBe('https://site.example/art/a.png')
  expect(first('https://site.example/cdn-cgi/image/width=400,quality=75/art/a.png')).toBe('https://site.example/art/a.png')
  expect(first('https://res.example/demo/image/upload/w_400,c_fill/v1/a.jpg')).toBe('https://res.example/demo/image/upload/v1/a.jpg')
  expect(first('https://blog.example/uploads/a-1024x768.jpg')).toBe('https://blog.example/uploads/a.jpg')
  expect(first('https://shop.example/files/a_400x.jpg?v=3')).toBe('https://shop.example/files/a.jpg?v=3')
})

test('signed addresses are never changed', () => {
  for (const address of ['https://cdn.example/a.jpg?w=400&s=0123456789abcdef0123', 'https://cdn.example/a.jpg?w=400&Signature=x', 'https://res.example/image/upload/s--abc--/w_400/a.jpg?token=1', 'https://scontent.example/a.jpg?stp=s640&oh=1&oe=2&width=3']) expect(largerFirst([address]).map((found) => found.address)).toEqual([address])
})

test('the picture as shown is always among them, and other addresses are left alone', () => {
  const shown = 'https://pbs.twimg.com/media/AbC?format=jpg&name=small'
  expect(largerFirst([shown]).at(-1)).toEqual({ address: shown, isKnownSite: false })
  expect(largerFirst(['https://i.pinimg.com/originals/ab/x.jpg'])).toEqual([{ address: 'https://i.pinimg.com/originals/ab/x.jpg', isKnownSite: true }])
  for (const address of ['https://example.com/a.png', 'data:image/png;base64,AA', 'blob:https://x.com/1', '']) expect(largerFirst([address])).toEqual([{ address, isKnownSite: false }])
})
