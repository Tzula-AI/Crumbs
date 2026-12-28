import { expect, test } from 'vitest'
import { bestVideo } from '../../extension/src/original'

const file = (id: string, size: number) => ({ address: `https://video.example/${id}/${size}.mp4`, size })

test('the largest file of the video that was pointed at wins', () => {
  const files = [file('1460323737035677698', 10), file('1460323737035677698', 40), file('1999999999999999999', 90)]
  expect(bestVideo({ files, poster: 'https://pictures.example/thumb/1460323737035677698/pu/a.jpg' })).toBe(files[1].address)
})

test('when the poster names no video, only a single file is certain enough', () => {
  expect(bestVideo({ files: [file('a', 10), file('b', 90)], poster: '' })).toBe('')
  expect(bestVideo({ files: [file('a', 10), file('a', 10)], poster: '' })).toBe(file('a', 10).address)
})

test('files that all belong to another video are left alone', () => {
  expect(bestVideo({ files: [file('1999999999999999999', 90)], poster: 'https://pictures.example/1460323737035677698/a.jpg' })).toBe('')
})
