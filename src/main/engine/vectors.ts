import type { DatabaseSync } from 'node:sqlite'
import type { Closest, Scanner } from './indexing/scanner'

export class Vectors {
  constructor(
    private readonly db: DatabaseSync,
    private readonly scanner: Scanner
  ) {}

  save(seq: number, space: string, textVersion: number, vector: Float32Array): void {
    this.db
      .prepare('INSERT OR REPLACE INTO embeddings (item_seq, space, text_version, vector) VALUES (?, ?, ?, ?)')
      .run(seq, space, textVersion, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength))
    this.scanner.changed(seq)
  }

  forget(seq: number): void {
    this.scanner.changed(seq)
  }

  get(space: string, seq: number): Float32Array | undefined {
    const row = this.db.prepare('SELECT vector FROM embeddings WHERE space = ? AND item_seq = ?').get(space, seq) as { vector: Uint8Array } | undefined
    return row && new Float32Array(row.vector.slice().buffer)
  }

  hasAny(space: string): boolean {
    return this.db.prepare('SELECT 1 FROM embeddings WHERE space = ? LIMIT 1').get(space) !== undefined
  }

  closest(space: string, wanted: Float32Array, among: Iterable<number>): Promise<Closest[]> {
    return this.scanner.closest('embeddings', space, wanted, among)
  }
}
