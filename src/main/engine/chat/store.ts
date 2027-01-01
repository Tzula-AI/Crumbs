import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Chat, ChatMessage, ChatSubject } from '@shared/types'
import { transaction } from '../database'
import type { Library } from '../library'
import { shorten } from '../text'
import { type ChangeRecord, type Forgotten, type LibraryChanges } from './changes'
import { readableText } from './text'

export interface MessageRow {
  id: string
  sender: ChatMessage['from']
  text: string
  state: ChatMessage['state']
  error: string
  about: ChatSubject | null
  attached_ids: string[]
  item_ids: string[]
  given_ids: string[]
  changes: ChangeRecord[]
  is_outdated: 0 | 1
  created_at: number
}

type ReplyChanges = Partial<Pick<MessageRow, 'text' | 'state' | 'error' | 'item_ids' | 'given_ids' | 'changes' | 'is_outdated'>>

const maxTitle = 48
const maxChosenTitle = 100
const listFields = ['attached_ids', 'item_ids', 'given_ids', 'changes'] as const

export class ChatStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library,
    private readonly libraryChanges: LibraryChanges
  ) {
    db.exec(`UPDATE chat_messages SET state = 'stopped' WHERE state IN ('searching', 'writing')`)
  }

  list(): Chat[] {
    return this.db.prepare('SELECT id, title, updated_at AS updatedAt FROM chats ORDER BY updated_at DESC, rowid DESC').all() as unknown as Chat[]
  }

  chat(id: string): Chat | null {
    const chat = this.db.prepare('SELECT id, title, updated_at AS updatedAt FROM chats WHERE id = ?').get(id)
    return (chat as Chat | undefined) ?? null
  }

  requireChat(id: string): Chat {
    const chat = this.chat(id)
    if (!chat) throw new Error('This chat no longer exists.')
    return chat
  }

  addQuestion(chatId: string | undefined, text: string, attachedIds: readonly string[], about: ChatSubject | null): string {
    const id = chatId ?? randomUUID()
    const now = this.library.now()
    transaction(this.db, () => {
      if (!chatId) this.db.prepare('INSERT INTO chats (id, title, updated_at) VALUES (?, ?, ?)').run(id, shorten(text, maxTitle), now)
      const insert = this.db.prepare(
        `INSERT INTO chat_messages (id, chat_id, sender, text, state, about, attached_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insert.run(randomUUID(), id, 'person', text, 'done', JSON.stringify(about), JSON.stringify(attachedIds), now)
      insert.run(randomUUID(), id, 'crumbs', '', 'searching', 'null', '[]', now)
      this.touch(id)
    })
    return id
  }

  messages(chatId: string): MessageRow[] {
    const rows = this.db.prepare('SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY seq').all(chatId)
    return rows.map(toRow)
  }

  changeReply(id: string, changes: ReplyChanges): MessageRow | null {
    const names = Object.keys(changes)
    const values = Object.values(changes).map((value) => (Array.isArray(value) ? JSON.stringify(value) : value))
    const row = this.db
      .prepare(`UPDATE chat_messages SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ? RETURNING *`)
      .get(...values, id)
    return row ? toRow(row) : null
  }

  forget(gone: Forgotten): void {
    const replies = this.db
      .prepare(
        `SELECT id, text, changes, EXISTS (SELECT 1 FROM json_each(given_ids) WHERE value IN (SELECT value FROM json_each(?))) AS knewIt FROM chat_messages
         WHERE sender = 'crumbs'`
      )
      .all(JSON.stringify([...gone.items.keys()])) as { id: string; text: string; changes: string; knewIt: 0 | 1 }[]
    for (const { id, text, changes, knewIt } of replies) {
      const clean = (JSON.parse(changes) as ChangeRecord[]).map((change) => this.libraryChanges.withoutWords(change, gone))
      const saysName = gone.renamed.some(({ before }) => text.toLowerCase().includes(before.toLowerCase()))
      if (knewIt || saysName || JSON.stringify(clean) !== changes) this.changeReply(id, { is_outdated: 1, changes: clean })
    }
  }

  touch(chatId: string): void {
    this.db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(this.library.now(), chatId)
  }

  rename(id: string, title: string): void {
    this.requireChat(id)
    const clean = shorten(title, maxChosenTitle)
    if (!clean) throw new Error('Give the chat a name.')
    this.db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(clean, id)
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM chats WHERE id = ?').run(id)
  }

  numberFor(chatId: string, itemId: string): number {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO chat_items (chat_id, number, item_id)
         VALUES (?, (SELECT coalesce(max(number), 0) + 1 FROM chat_items WHERE chat_id = ?), ?)`
      )
      .run(chatId, chatId, itemId)
    const row = this.db.prepare('SELECT number FROM chat_items WHERE chat_id = ? AND item_id = ?').get(chatId, itemId)
    return Number(row!.number)
  }

  itemIdsFor(chatId: string, numbers: readonly number[]): string[] {
    const find = this.db.prepare('SELECT item_id FROM chat_items WHERE chat_id = ? AND number = ?')
    return numbers.flatMap((number) => {
      const row = Number.isSafeInteger(number) ? (find.get(chatId, number) as { item_id: string } | undefined) : undefined
      return row ? [row.item_id] : []
    })
  }

  toMessage(chatId: string, row: MessageRow): ChatMessage {
    const titleOf = (number: number) => this.library.row(this.itemIdsFor(chatId, [number])[0] ?? '')?.title ?? ''
    return {
      id: row.id,
      from: row.sender,
      text: row.sender === 'crumbs' ? readableText(row.text, row.state === 'writing', titleOf) : row.text,
      items: this.library.visibleItems(row.item_ids),
      attachedItems: this.library.visibleItems(row.attached_ids),
      changes: row.changes.map((change) => this.libraryChanges.shown(change)),
      about: row.about,
      state: row.state,
      error: row.error,
      createdAt: row.created_at
    }
  }
}

function toRow(stored: Record<string, unknown>): MessageRow {
  const lists = Object.fromEntries(listFields.map((name) => [name, JSON.parse(String(stored[name]))]))
  return { ...stored, ...lists, about: JSON.parse(String(stored.about)) } as unknown as MessageRow
}
