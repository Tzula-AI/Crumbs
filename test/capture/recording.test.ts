import { expect, test } from 'vitest'
import { byteRange } from '../../src/main/media-range'
import { loudnessBars } from '../../src/renderer/src/capture/media-details'
import { finishWebm } from '../../src/renderer/src/capture/webm'

const element = (id: number[], data: number[]) => [...id, 0x40 | (data.length >> 8), data.length & 255, ...data]
const openEnded = (id: number[], data: number[]) => [...id, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...data]
const block = (track: number, time: number, isKeyframe: boolean) => element([0xa3], [0x80 | track, time >> 8, time & 255, isKeyframe ? 0x80 : 0, 1, 2, 3])
const HEADER = element([0x1a, 0x45, 0xdf, 0xa3], [])
const SEGMENT = [0x18, 0x53, 0x80, 0x67]
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75]
const TRACKS = element([0x16, 0x54, 0xae, 0x6b], [...element([0xae], [0xd7, 0x81, 1, 0x83, 0x81, 2]), ...element([0xae], [0xd7, 0x81, 2, 0x83, 0x81, 1])])

test('a live recording gets its length and an index of keyframes', () => {
  const live = Uint8Array.from([...HEADER, ...openEnded(SEGMENT, [
    ...TRACKS,
    ...openEnded(CLUSTER, [0xe7, 0x81, 0, ...block(1, 0, true), ...block(2, 5, true), ...block(2, 38, false)]),
    ...openEnded(CLUSTER, [0xe7, 0x82, 0x03, 0xe8, ...block(1, 0, true), ...block(2, 0, true), ...block(2, 33, false)])
  ])])
  const { bytes, durationMs } = finishWebm(live)
  expect(durationMs).toBe(1066)
  const hex = Buffer.from(bytes).toString('hex')
  expect(hex.match(/1f43b675/g)).toHaveLength(2)
  const cueAt = [...hex.matchAll(/f10100000000000008([0-9a-f]{16})/g)].map((match) => Number.parseInt(match[1], 16))
  const segmentData = hex.indexOf('18538067') / 2 + 12
  expect(cueAt).toHaveLength(2)
  for (const position of cueAt) expect(hex.slice((segmentData + position) * 2, (segmentData + position) * 2 + 8)).toBe('1f43b675')
  expect(finishWebm(bytes)).toEqual({ bytes, durationMs })
})

test('a recording with nothing in it is refused', () => {
  expect(() => finishWebm(new Uint8Array())).toThrow('empty')
})

test('the waveform follows the loudness and stays between 0 and 1', () => {
  const samples = Float32Array.from({ length: 7200 }, (_, index) => (index < 3600 ? 0.1 : -0.4))
  const bars = loudnessBars([samples, new Float32Array(7200)])
  expect(bars).toHaveLength(72)
  expect([bars[0], bars[71]]).toEqual([0.25, 1])
  expect(loudnessBars([new Float32Array(7200)]).every((bar) => bar === 0)).toBe(true)
})

test('byte ranges follow the request and never leave the file', () => {
  expect(byteRange(null, 100)).toBeNull()
  expect(byteRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
  expect(byteRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
  expect(byteRange('bytes=-5', 100)).toEqual({ start: 95, end: 99 })
  expect(byteRange('bytes=10-900', 100)).toEqual({ start: 10, end: 99 })
  expect(byteRange('bytes=100-', 100)).toBe('unsatisfiable')
})
