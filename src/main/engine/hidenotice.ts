import type { DatabaseSync } from 'node:sqlite'
import type { ChatSubject, HideNotice, TakenWords } from '@shared/types'
import type { ItemRow } from './library'

export interface StoredNotice {
  taken: Omit<TakenWords, 'ownerName'>[]
  groups: Pick<ChatSubject, 'kind' | 'id'>[]
  items: string[]
  hasTellingLink: boolean
  left: HideNotice['left']
  isUnread: boolean
  readPictures: string[]
}

export const groupTables = { board: 'boards', style: 'styles' } as const

const noNotice = (): StoredNotice => ({ taken: [], groups: [], items: [], hasTellingLink: false, left: { words: [], places: 0 }, isUnread: false, readPictures: [] })

export const storedNotice = ({ hide_notice }: Pick<ItemRow, 'hide_notice'>): StoredNotice =>
  hide_notice ? (JSON.parse(hide_notice) as StoredNotice) : noNotice()

export function noticeOf(db: DatabaseSync, row: ItemRow): HideNotice | null {
  if (!row.hide_notice) return null
  const { taken, groups, items, hasTellingLink, left, isUnread } = storedNotice(row)
  const nameOf = (kind: TakenWords['kind'], id: string) => {
    const select = kind === 'board' || kind === 'style' ? `SELECT name FROM ${groupTables[kind]} WHERE id = ?` : 'SELECT title AS name FROM items WHERE id = ?'
    return (db.prepare(select).get(id) as { name: string } | undefined)?.name
  }
  return {
    title: row.title_edited && row.title_by === 'person' ? row.title : '',
    note: row.note_by === 'person' ? row.note : '',
    tags: JSON.parse(row.own_tags) as string[],
    link: hasTellingLink ? row.url : '',
    left,
    isUnread,
    groups: groups.flatMap(({ kind, id }) => {
      const name = nameOf(kind, id)
      return name === undefined ? [] : [{ kind, id, name }]
    }),
    items: items.flatMap((id) => {
      const title = nameOf('title', id)
      return title === undefined ? [] : [{ id, title }]
    }),
    taken: taken.flatMap((words) => {
      const ownerName = words.ownerId && nameOf(words.kind, words.ownerId)
      return ownerName === undefined ? [] : [{ ...words, ownerName }]
    })
  }
}
