import type { DatabaseSync } from 'node:sqlite'

export interface Scored {
  seq: number
  score: number
}

export class Vectors {
  private model = ''
  private bySeq = new Map<number, Float32Array>()

  constructor(private readonly db: DatabaseSync) {}

  save(seq: number, model: string, textVersion: number, vector: Float32Array): void {
    this.db
      .prepare('INSERT OR REPLACE INTO embeddings (item_seq, model, text_version, vector) VALUES (?, ?, ?, ?)')
      .run(seq, model, textVersion, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength))
    if (model === this.model) this.bySeq.set(seq, vector)
  }

  forget(seq: number): void {
    this.bySeq.delete(seq)
  }

  get(model: string, seq: number): Float32Array | undefined {
    return this.load(model).get(seq)
  }

  count(model: string): number {
    return this.load(model).size
  }

  closest(model: string, wanted: Float32Array, among: Iterable<number>): Scored[] {
    const vectors = this.load(model)
    const scored: Scored[] = []
    for (const seq of among) {
      const vector = vectors.get(seq)
      if (vector?.length === wanted.length) scored.push({ seq, score: dot(vector, wanted) })
    }
    return scored.sort((one, other) => other.score - one.score)
  }

  private load(model: string): Map<number, Float32Array> {
    if (model === this.model) return this.bySeq
    this.model = model
    this.bySeq = new Map()
    const rows = this.db.prepare('SELECT item_seq, vector FROM embeddings WHERE model = ?').iterate(model)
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
