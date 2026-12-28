import type { Outputs, PictureOutput } from './library'

export interface Packed {
  space: string
  size: number
  pictures: [id: string, facts: Omit<PictureOutput, 'vector'>][]
  words: string[]
}

const largest = 127

export function pack({ space, pictures, words }: Outputs): { facts: Packed; vectors: Int8Array } {
  const all = [...Object.values(pictures).map(({ vector }) => vector), ...Object.values(words)]
  const size = all[0].length
  const vectors = new Int8Array(all.length * size)
  all.forEach((vector, row) => {
    const scale = largest / Math.max(...vector.map(Math.abs))
    vector.forEach((value, at) => (vectors[row * size + at] = Math.round(value * scale)))
  })
  const facts = Object.entries(pictures).map(([id, { width, height, palette, text }]): Packed['pictures'][number] => [id, { width, height, palette, text }])
  return { facts: { space, size, pictures: facts, words: Object.keys(words) }, vectors }
}

export function unpack({ space, size, pictures, words }: Packed, vectors: Int8Array): Outputs {
  const vectorAt = (row: number) => {
    const stored = Array.from(vectors.subarray(row * size, (row + 1) * size))
    const length = Math.hypot(...stored)
    return stored.map((value) => value / length)
  }
  return {
    space,
    pictures: Object.fromEntries(pictures.map(([id, facts], row) => [id, { ...facts, vector: vectorAt(row) }])),
    words: Object.fromEntries(words.map((text, at) => [text, vectorAt(pictures.length + at)]))
  }
}
