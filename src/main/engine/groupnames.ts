import type { DatabaseSync } from 'node:sqlite'
import type { Writer } from './writers'

type Table = 'boards' | 'styles'

export interface NameWriter {
  name_by: Writer | 'unknown'
  name_sources: string
}

export interface PlainName {
  id: string
  before: string
  name: string
}

const kinds = {
  boards: { plain: 'Board', members: 'SELECT item_seq FROM placements WHERE board_id = boards.id', ownText: `''` },
  styles: { plain: 'Style', members: 'SELECT item_seq FROM style_items WHERE style_id = styles.id', ownText: `iif(description_ai, '', description)` }
} as const

export function markName(db: DatabaseSync, table: Table, id: string, name_by: Writer, sources: readonly string[]): void {
  putNameWriter(db, table, id, { name_by, name_sources: name_by === 'person' ? '[]' : JSON.stringify(sources) })
}

export function nameWriterOf(db: DatabaseSync, table: Table, id: string): NameWriter {
  return db.prepare(`SELECT name_by, name_sources FROM ${table} WHERE id = ?`).get(id) as unknown as NameWriter
}

export function putNameWriter(db: DatabaseSync, table: Table, id: string, { name_by, name_sources }: NameWriter): void {
  db.prepare(`UPDATE ${table} SET name_by = ?, name_sources = ? WHERE id = ?`).run(name_by, name_sources, id)
}

export function makeNamesPlain(db: DatabaseSync, table: Table, item: { seq: number; id: string }, tells: (text: string) => boolean): { renamed: PlainName[]; stillShared: string[]; left: string[] } {
  const { plain, members, ownText } = kinds[table]
  const isPlain = new RegExp(`^${plain}( \\d+)?$`)
  const groups = db
    .prepare(
      `SELECT id, name, name_by, ${ownText} AS own_text,
         ? IN (${members}) OR EXISTS (SELECT 1 FROM json_each(name_sources) WHERE value = ?) AS is_around FROM ${table} ORDER BY created_at, rowid`
    )
    .all(item.seq, item.id) as { id: string; name: string; name_by: NameWriter['name_by']; own_text: string; is_around: 0 | 1 }[]
  const taken = new Set(groups.map(({ name }) => name.toLowerCase()))
  const renamed: PlainName[] = []
  const stillShared: string[] = []
  const left: string[] = []
  for (const { id, name: before, name_by, own_text, is_around } of groups) {
    const isTelling = tells(before)
    const goes = !isPlain.test(before) && (isTelling ? name_by !== 'person' : name_by === 'ai' && is_around)
    if (goes) {
      let name: string = plain
      for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${plain} ${number}`
      taken.add(name.toLowerCase())
      db.prepare(`UPDATE ${table} SET name = ?, name_by = 'ai' WHERE id = ?`).run(name, id)
      renamed.push({ id, before, name })
    }
    if ((!goes && (isTelling || (name_by !== 'ai' && is_around))) || tells(own_text)) stillShared.push(id)
    else if (!goes) left.push(before)
  }
  return { renamed, stillShared, left }
}
