import { expect, test } from 'vitest'
import { onlySound, type SoundsHere } from '../../extension/src/playing-sound'

const here = (more: Partial<SoundsHere>): SoundsHere => ({ frame: 'https://a.example/', playing: [], sounds: [], hasOther: false, ...more })

test('a sound is only named when nothing else could be playing', () => {
  expect(onlySound([here({}), here({ sounds: ['https://a.example/a.mp3'] })])).toBe('https://a.example/a.mp3')
  expect(onlySound([here({ sounds: ['https://a.example/a.mp3', 'https://a.example/click.wav'] })])).toBe('')
  expect(onlySound([here({ sounds: ['https://a.example/a.mp3'], hasOther: true })])).toBe('')
  expect(onlySound([here({ sounds: ['https://a.example/a.mp3'] }), here({ hasOther: true })])).toBe('')
  expect(onlySound([here({ playing: ['https://a.example/b.mp3'], sounds: ['https://a.example/a.mp3'], hasOther: true })])).toBe('https://a.example/b.mp3')
  expect(onlySound([here({ playing: ['https://a.example/b.mp3', 'unknown'] })])).toBe('')
  expect(onlySound([])).toBe('')
})
