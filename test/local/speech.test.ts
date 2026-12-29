import { expect, test } from 'vitest'
import { loudnessOverTime } from '../../src/main/local/page/spectrum'
import { isLikelySpeech, withoutQuietEnds } from '../../src/main/local/page/speech'

test('looping words, single words and notes of music are not taken for speech', () => {
  expect(isLikelySpeech('Tomorrow is the day of the day. Tomorrow is the day of the day of the day. Today is the day of the day')).toBe(false)
  expect(isLikelySpeech('♪ Cuckoo cuckoo rat ♪')).toBe(false)
  expect(isLikelySpeech('You')).toBe(false)
  expect(isLikelySpeech('')).toBe(false)
  expect(isLikelySpeech('Please close the window before you leave, it rains into the hall.')).toBe(true)
  expect(isLikelySpeech('Doors closing.')).toBe(true)
})

test('quiet ends are cut and a soft voice is made louder', () => {
  const samples = new Float32Array(48_000)
  for (let at = 16_000; at < 32_000; at++) samples[at] = 0.02 * Math.sin(at / 5)
  const kept = withoutQuietEnds(samples)
  expect(kept.length).toBeGreaterThan(16_000)
  expect(kept.length).toBeLessThan(26_000)
  expect(Math.max(...kept)).toBeCloseTo(0.5, 1)
  expect(withoutQuietEnds(new Float32Array(16_000))).toHaveLength(0)
})

test('a tone is loudest in the band it belongs to, all the time', () => {
  const shape = { rate: 48_000, size: 1024, hop: 480, bands: 64, from: 50, to: 14_000 }
  const loudestAt = (hertz: number) => {
    const { data, frames } = loudnessOverTime(Float32Array.from({ length: 48_000 }, (_, at) => Math.sin((2 * Math.PI * hertz * at) / shape.rate)), shape)
    expect(frames).toBe(101)
    const bands = Array.from({ length: frames }, (_, frame) => data.slice(frame * 64, (frame + 1) * 64)).map((row) => row.indexOf(Math.max(...row)))
    expect(new Set(bands.slice(2, -2)).size).toBe(1)
    return bands[50]
  }
  const [low, middle, high] = [200, 1000, 8000].map(loudestAt)
  expect(low).toBeLessThan(middle)
  expect(middle).toBeLessThan(high)
})
