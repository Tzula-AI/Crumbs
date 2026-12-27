import type { DatabaseSync } from 'node:sqlite'

export interface Scored {
  seq: number
  score: number
}

export class Vectors {
  private space = ''
  private bySeq = new Map<number, Float32Array>()

  constructor(private readonly db: DatabaseSync) {}

  save(seq: number, space: string, textVersion: number, vector: Float32Array): void {
    this.db
      .prepare('INSERT OR REPLACE INTO embeddings (item_seq, space, text_version, vector) VALUES (?, ?, ?, ?)')
      .run(seq, space, textVersion, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength))
    if (space === this.space) this.bySeq.set(seq, vector)
  }

  forget(seq: number): void {
    this.bySeq.delete(seq)
  }

  get(space: string, seq: number): Float32Array | undefined {
    return this.load(space).get(seq)
  }

  count(space: string): number {
    return this.load(space).size
  }

  closest(space: string, wanted: Float32Array, among: Iterable<number>): Scored[] {
    const vectors = this.load(space)
    const scored: Scored[] = []
    for (const seq of among) {
      const vector = vectors.get(seq)
      if (vector?.length === wanted.length) scored.push({ seq, score: dot(vector, wanted) })
    }
    return scored.sort((one, other) => other.score - one.score)
  }

  private load(space: string): Map<number, Float32Array> {
    if (space === this.space) return this.bySeq
    this.space = space
    this.bySeq = new Map()
    const rows = this.db.prepare('SELECT item_seq, vector FROM embeddings WHERE space = ?').iterate(space)
    for (const row of rows as Iterable<unknown>) {
      const { item_seq, vector } = row as { item_seq: number; vector: Uint8Array }
      this.bySeq.set(item_seq, new Float32Array(vector.slice().buffer))
    }
    return this.bySeq
  }
}

function dot(one: Float32Array, other: Float32Array): number {
  let sum = 0
  for (let at = 0; at < one.length; at++) sum += one[at] * other[at]
  return sum
}
