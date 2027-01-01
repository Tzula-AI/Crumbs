import type { DatabaseSync } from 'node:sqlite'
import { hiddenAreas, type Mark } from '@shared/marks'
import type { MediaExt, StoredPicture } from './media'

export interface MarkupRow {
  item_seq: number
  picture: string
  revision: number
  marks: string
  shown_key: string
  shown_ext: MediaExt | ''
  shown_thumb_ext: MediaExt | ''
}

export class Markups {
  constructor(private readonly db: DatabaseSync) {}

  of(seqs: readonly number[]): MarkupRow[] {
    return this.db
      .prepare('SELECT * FROM markups WHERE item_seq IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(seqs)) as unknown as MarkupRow[]
  }

  get(seq: number, picture: string): MarkupRow | null {
    return (this.db.prepare('SELECT * FROM markups WHERE item_seq = ? AND picture = ?').get(seq, picture) as MarkupRow | undefined) ?? null
  }

  put({ item_seq, picture, revision, marks, shown_key, shown_ext, shown_thumb_ext }: MarkupRow): void {
    this.db
      .prepare('INSERT OR REPLACE INTO markups (item_seq, picture, revision, marks, shown_key, shown_ext, shown_thumb_ext) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(item_seq, picture, revision, marks, shown_key, shown_ext, shown_thumb_ext)
  }

  hidesPart(seq: number): boolean {
    return this.of([seq]).some(({ marks }) => hiddenAreas(JSON.parse(marks) as Mark[]).length > 0)
  }

  writtenOn(seq: number): string {
    return this.of([seq])
      .flatMap(({ marks }) => (JSON.parse(marks) as Mark[]).map((mark) => ('text' in mark ? mark.text : '')))
      .filter(Boolean)
      .join('\n')
  }
}

export function finishedPicture({ shown_key, shown_ext, shown_thumb_ext }: MarkupRow): StoredPicture | null {
  return shown_ext ? { key: shown_key, ext: shown_ext, thumbExt: shown_thumb_ext } : null
}
