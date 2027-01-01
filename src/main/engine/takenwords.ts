import type { DatabaseSync } from 'node:sqlite'
import type { TakenWords } from '@shared/types'

export const groupTables = { board: 'boards', style: 'styles' } as const

export const replaced = ''

interface TakenRow {
  id: string
  hidden_id: string
  owner_id: string
  kind: TakenWords['kind']
  words: string
  owner_name: string
}

const select = `SELECT taken_words.*, coalesce(
  CASE kind WHEN 'board' THEN (SELECT name FROM boards WHERE id = owner_id) WHEN 'style' THEN (SELECT name FROM styles WHERE id = owner_id)
    ELSE (SELECT title FROM items WHERE id = owner_id) END, '') AS owner_name FROM taken_words`

const toTaken = ({ id, hidden_id, kind, words, owner_id, owner_name }: TakenRow): TakenWords => ({ id, kind, words: JSON.parse(words) as string[], ownerId: owner_id, ownerName: owner_name, isReplaced: hidden_id === replaced })

const read = (db: DatabaseSync, where: string, ...values: string[]): TakenRow[] => db.prepare(`${select} WHERE ${where} ORDER BY taken_words.rowid`).all(...values) as unknown as TakenRow[]

export const takenFor = (db: DatabaseSync, hiddenId: string): TakenWords[] => read(db, 'hidden_id = ?', hiddenId).map(toTaken)

export const takenFrom = (db: DatabaseSync, ownerId: string): TakenWords[] => read(db, 'owner_id = ? AND hidden_id <> owner_id', ownerId).map(toTaken)

export function takenWith(db: DatabaseSync, takenId: string): (TakenWords & { hiddenId: string }) | null {
  const [row] = read(db, 'taken_words.id = ?', takenId)
  return row ? { ...toTaken(row), hiddenId: row.hidden_id } : null
}

export function addTaken(db: DatabaseSync, hiddenId: string, { id, ownerId, kind, words }: Omit<TakenWords, 'ownerName' | 'isReplaced'>): void {
  db.prepare('INSERT INTO taken_words (id, hidden_id, owner_id, kind, words) VALUES (?, ?, ?, ?, ?)').run(id, hiddenId, ownerId, kind, JSON.stringify(words))
}

export function removeTaken(db: DatabaseSync, takenId: string): void {
  db.prepare('DELETE FROM taken_words WHERE id = ?').run(takenId)
}
