import type { DatabaseSync } from 'node:sqlite'
import type { ChatSubject, HideNotice } from '@shared/types'
import type { ItemRow } from './library'
import { groupTables, takenFor } from './takenwords'
import { tellingWords } from './writers'

export interface LeftWords {
  words: string[]
  places: number
}

export interface StoredNotice {
  groups: Pick<ChatSubject, 'kind' | 'id'>[]
  items: string[]
  hasTellingLink: boolean
  left: LeftWords[]
  isUnread: boolean
  readPictures: string[]
}

const noNotice = (): StoredNotice => ({ groups: [], items: [], hasTellingLink: false, left: [], isUnread: false, readPictures: [] })

export const storedNotice = ({ hide_notice }: Pick<ItemRow, 'hide_notice'>): StoredNotice => (hide_notice ? (JSON.parse(hide_notice) as StoredNotice) : noNotice())

export function noticeOf(db: DatabaseSync, row: ItemRow): HideNotice | null {
  if (!row.hide_notice) return null
  const { groups, items, hasTellingLink, left, isUnread } = storedNotice(row)
  const nameIn = (select: string, id: string) => (db.prepare(`${select} WHERE id = ?`).get(id) as { name: string } | undefined)?.name
  return {
    title: row.title_edited && row.title_by === 'person' ? row.title : '',
    note: row.note_by === 'person' ? row.note : '',
    tags: JSON.parse(row.own_tags) as string[],
    link: hasTellingLink ? row.url : '',
    left: leftBeside(row, left),
    isUnread,
    groups: groups.flatMap(({ kind, id }) => {
      const name = nameIn(`SELECT name FROM ${groupTables[kind]}`, id)
      return name === undefined ? [] : [{ kind, id, name }]
    }),
    items: items.flatMap((id) => {
      const title = nameIn('SELECT title AS name FROM items', id)
      return title === undefined ? [] : [{ id, title }]
    }),
    taken: takenFor(db, row.id)
  }
}

function leftBeside(row: ItemRow, left: readonly LeftWords[]): HideNotice['left'] {
  if (!left.length) return { words: [], places: 0, isPending: false }
  if (row.ai === 'pending') return { words: [], places: 0, isPending: true }
  const stillSeen = tellingWords([row.title, row.tags, row.summary, row.readable_text, row.local_text].join(' '))
  const placesOf = new Map<string, number>()
  let places = 0
  for (const group of left) {
    const hidden = group.words.filter((word) => !stillSeen.has(word))
    if (hidden.length) places += group.places
    for (const word of hidden) placesOf.set(word, (placesOf.get(word) ?? 0) + group.places)
  }
  return { words: [...placesOf].sort(([, one], [, other]) => one - other).map(([word]) => word), places, isPending: false }
}
