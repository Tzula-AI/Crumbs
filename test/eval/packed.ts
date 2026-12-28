import { areasOf } from '../../src/main/local/page/areas'
import type { Outputs, PictureOutput } from './library'

export interface Packed {
  space: string
  size: number
  pictures: [id: string, facts: Omit<PictureOutput, 'vector' | 'parts'>][]
  words: string[]
}

export interface PackedVectors {
  whole: Int8Array
  parts: Uint8Array
}

const largest = 127
const largestOfSixBits = 31
const middleOfSixBits = 32

export function pack({ space, pictures, words }: Outputs): { facts: Packed } & PackedVectors {
  const seen = Object.values(pictures)
  const all = [...seen.map(({ vector }) => vector), ...Object.values(words)]
  const size = all[0].length
  const whole = new Int8Array(all.length * size)
  all.forEach((vector, row) => whole.set(scaled(vector, largest), row * size))
  const ofParts = seen.flatMap(({ parts }) => parts.map(({ vector }) => vector))
  const parts = new Uint8Array((ofParts.length * size * 3) / 4)
  ofParts.forEach((vector, row) => {
    const values = scaled(vector, largestOfSixBits).map((value) => value + middleOfSixBits)
    for (let at = 0, to = (row * size * 3) / 4; at < size; at += 4, to += 3) {
      const four = (values[at] << 18) | (values[at + 1] << 12) | (values[at + 2] << 6) | values[at + 3]
      parts.set([four >> 16, (four >> 8) & 255, four & 255], to)
    }
  })
  const facts = Object.entries(pictures).map(([id, { width, height, palette, text }]): Packed['pictures'][number] => [id, { width, height, palette, text }])
  return { facts: { space, size, pictures: facts, words: Object.keys(words) }, whole, parts }
}

export function unpack({ space, size, pictures, words }: Packed, { whole, parts }: PackedVectors): Outputs {
  const wholeAt = (row: number) => unit(Array.from(whole.subarray(row * size, (row + 1) * size)))
  let nextPart = 0
  const takePart = () => {
    const from = (nextPart++ * size * 3) / 4
    return unit(Array.from({ length: size }, (_, at) => {
      const start = from + Math.floor(at / 4) * 3
      const four = (parts[start] << 16) | (parts[start + 1] << 8) | parts[start + 2]
      return ((four >> (18 - (at % 4) * 6)) & 63) - middleOfSixBits
    }))
  }
  return {
    space,
    pictures: Object.fromEntries(
      pictures.map(([id, facts], row) => [id, { ...facts, vector: wholeAt(row), parts: areasOf(facts.width, facts.height).map((area) => ({ area, vector: takePart() })) }])
    ),
    words: Object.fromEntries(words.map((text, at) => [text, wholeAt(pictures.length + at)]))
  }
}

function scaled(vector: readonly number[], limit: number): number[] {
  const scale = limit / vector.reduce((top, value) => Math.max(top, Math.abs(value)), 0)
  return vector.map((value) => Math.round(value * scale))
}

function unit(values: number[]): number[] {
  const length = Math.hypot(...values)
  return values.map((value) => value / length)
}
