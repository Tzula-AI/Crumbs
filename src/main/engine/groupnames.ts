import type { DatabaseSync } from 'node:sqlite'
import type { Writer } from './writers'

type Table = 'boards' | 'styles'

export interface NameWriter {
  name_ai: 0 | 1
  name_sources: string
}

export interface PlainName {
  id: string
  before: string
  name: string
}

const kinds = {
  boards: { plain: 'Board', members: 'SELECT item_seq FROM placements WHERE board_id = boards.id' },
  styles: { plain: 'Style', members: 'SELECT item_seq FROM style_items WHERE style_id = styles.id' }
} as const

export function markName(db: DatabaseSync, table: Table, id: string, writer: Writer, sources: readonly string[]): void {
  putNameWriter(db, table, id, { name_ai: writer === 'ai' ? 1 : 0, name_sources: writer === 'ai' ? JSON.stringify(sources) : '[]' })
}

export function nameWriterOf(db: DatabaseSync, table: Table, id: string): NameWriter {
  return db.prepare(`SELECT name_ai, name_sources FROM ${table} WHERE id = ?`).get(id) as unknown as NameWriter
}

export function putNameWriter(db: DatabaseSync, table: Table, id: string, { name_ai, name_sources }: NameWriter): void {
  db.prepare(`UPDATE ${table} SET name_ai = ?, name_sources = ? WHERE id = ?`).run(name_ai, name_sources, id)
}

export function makeNamesPlain(db: DatabaseSync, table: Table, item: { seq: number; id: string }): PlainName[] {
  const { plain, members } = kinds[table]
  const isPlain = new RegExp(`^${plain}( \\d+)?$`)
  const around = db
    .prepare(`SELECT id, name, name_ai FROM ${table} WHERE ? IN (${members}) OR EXISTS (SELECT 1 FROM json_each(name_sources) WHERE value = ?)`)
    .all(item.seq, item.id) as { id: string; name: string; name_ai: 0 | 1 }[]
  const taken = new Set((db.prepare(`SELECT lower(name) AS name FROM ${table}`).all() as { name: string }[]).map(({ name }) => name))
  return around.map(({ id, name: before, name_ai }) => {
    if (!name_ai || isPlain.test(before)) return { id, before, name: before }
    let name: string = plain
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${plain} ${number}`
    taken.add(name.toLowerCase())
    db.prepare(`UPDATE ${table} SET name = ? WHERE id = ?`).run(name, id)
    return { id, before, name }
  })
}
