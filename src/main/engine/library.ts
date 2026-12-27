import type { DatabaseSync } from 'node:sqlite'
import type { AiState, HexColor, Item, ItemPatch, ItemType } from '@shared/types'
import { transaction } from './database'
import type { MediaExt, Picture, StoredPicture } from './media'
import { normalizeTags } from './text'

export type PageState = 'none' | 'pending' | 'read' | 'failed'

export interface ItemRow {
  seq: number
  id: string
  type: ItemType
  title: string
  title_edited: 0 | 1
  note: string
  summary: string
  readable_text: string
  tags: string
  tags_edited: 0 | 1
  palette: string
  url: string
  source: string
  artist: string
  artwork_url: string
  media_ext: MediaExt | ''
  width: number
  height: number
  created_at: number
  binned_at: number | null
  ai: AiState
  ai_error: string
  page: PageState
  text_version: number
}

export type NewItem = Pick<
  ItemRow,
  'id' | 'type' | 'title' | 'note' | 'url' | 'source' | 'artist' | 'artwork_url' | 'ai' | 'ai_error' | 'page'
> & { picture: Picture | null }

type ItemChanges = Partial<Omit<ItemRow, 'seq' | 'id' | 'created_at'>>

const binLifetimeMs = 30 * 24 * 60 * 60 * 1000

export class Library {
  constructor(private readonly db: DatabaseSync) {}

  insert(item: NewItem): ItemRow {
    const { picture } = item
    return transaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO items (id, type, title, note, url, source, artist, artwork_url, ai, ai_error, page, media_ext, width, height, palette, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          item.id, item.type, item.title, item.note, item.url, item.source, item.artist, item.artwork_url, item.ai, item.ai_error, item.page,
          picture?.ext ?? '', picture?.width ?? 0, picture?.height ?? 0, JSON.stringify(picture?.palette ?? []), Date.now()
        )
      const row = this.row(item.id)!
      this.indexWords(row)
      return row
    })
  }

  row(id: string): ItemRow | null {
    return (this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as ItemRow | undefined) ?? null
  }

  rowBySeq(seq: number): ItemRow | null {
    return (this.db.prepare('SELECT * FROM items WHERE seq = ?').get(seq) as ItemRow | undefined) ?? null
  }

  visibleRow(id: string): ItemRow {
    const row = this.row(id)
    if (!row || row.binned_at !== null) throw new Error('This item no longer exists.')
    return row
  }

  itemsInOrder(seqs: readonly number[]): Item[] {
    if (!seqs.length) return []
    const wanted = JSON.stringify(seqs)
    const rows = this.db
      .prepare('SELECT * FROM items WHERE seq IN (SELECT value FROM json_each(?))')
      .all(wanted) as unknown as ItemRow[]
    const placed = this.db
      .prepare('SELECT item_seq, board_id FROM placements WHERE item_seq IN (SELECT value FROM json_each(?)) ORDER BY rowid')
      .all(wanted) as { item_seq: number; board_id: string }[]
    const boardsBySeq = new Map<number, string[]>()
    for (const { item_seq, board_id } of placed) {
      const boardIds = boardsBySeq.get(item_seq)
      if (boardIds) boardIds.push(board_id)
      else boardsBySeq.set(item_seq, [board_id])
    }
    const rowBySeq = new Map(rows.map((row) => [row.seq, row]))
    return seqs.flatMap((seq) => {
      const row = rowBySeq.get(seq)
      return row ? [toItem(row, boardsBySeq.get(seq) ?? [])] : []
    })
  }

  item(id: string): Item | null {
    const row = this.row(id)
    return row && row.binned_at === null ? this.itemsInOrder([row.seq])[0] : null
  }

  change(seq: number, changes: ItemChanges): void {
    transaction(this.db, () => this.applyChanges(seq, changes))
  }

  applyChanges(seq: number, changes: ItemChanges): void {
    const names = Object.keys(changes)
    if (!names.length) return
    const values = Object.values(changes)
    this.db.prepare(`UPDATE items SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE seq = ?`).run(...values, seq)
    this.indexWords(this.rowBySeq(seq)!)
  }

  edit(id: string, patch: ItemPatch): void {
    const row = this.visibleRow(id)
    const changes: ItemChanges = {}
    if (typeof patch.title === 'string') {
      const title = patch.title.trim().slice(0, 300)
      if (title && title !== row.title) Object.assign(changes, { title, title_edited: 1 })
    }
    if (typeof patch.note === 'string' && patch.note !== row.note) changes.note = patch.note
    if (Array.isArray(patch.tags)) {
      const tags = JSON.stringify(normalizeTags(patch.tags))
      if (tags !== row.tags) Object.assign(changes, { tags, tags_edited: 1 })
    }
    if (Object.keys(changes).length) this.change(row.seq, { ...changes, text_version: row.text_version + 1 })
  }

  mostUsedTags(limit: number): { tag: string; count: number }[] {
    const rows = this.db
      .prepare(
        `SELECT value AS tag, count(*) AS count FROM items, json_each(items.tags)
         WHERE binned_at IS NULL GROUP BY value ORDER BY count DESC, tag LIMIT ?`
      )
      .all(limit) as { tag: string; count: number }[]
    return rows.map(({ tag, count }) => ({ tag, count }))
  }

  setBinned(ids: readonly string[], binnedAt: number | null): void {
    this.db
      .prepare(
        `UPDATE items SET binned_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND (binned_at IS NULL) = ?`
      )
      .run(binnedAt, JSON.stringify(ids), binnedAt === null ? 0 : 1)
  }

  removeExpired(): { id: string; ext: MediaExt | '' }[] {
    return transaction(this.db, () => {
      const expired = this.db
        .prepare('DELETE FROM items WHERE binned_at < ? RETURNING seq, id, media_ext AS ext')
        .all(Date.now() - binLifetimeMs) as { seq: number; id: string; ext: MediaExt | '' }[]
      for (const { seq } of expired) this.db.prepare('DELETE FROM item_words WHERE rowid = ?').run(seq)
      return expired
    })
  }

  storedPictures(): StoredPicture[] {
    return this.db.prepare(`SELECT id, media_ext AS ext FROM items WHERE media_ext <> ''`).all() as unknown as StoredPicture[]
  }

  startedAt(): number {
    return (this.db.prepare(`SELECT value FROM settings WHERE name = 'libraryStartedAt'`).get() as { value: number }).value
  }

  setUnreadAi({ ai, ai_error }: Pick<ItemRow, 'ai' | 'ai_error'>, blockedByErrors: readonly string[]): void {
    this.db
      .prepare(`UPDATE items SET ai = ?, ai_error = ? WHERE ai IN ('pending', 'off') OR (ai = 'failed' AND ai_error IN (SELECT value FROM json_each(?)))`)
      .run(ai, ai_error, JSON.stringify(blockedByErrors))
  }

  retryFailedAi(): void {
    this.db.prepare(`UPDATE items SET ai = 'pending', ai_error = '' WHERE ai = 'failed'`).run()
  }

  nextUnreadPage(busy: number[]): number | null {
    return this.firstSeq(
      `SELECT seq FROM items WHERE page = 'pending' AND binned_at IS NULL
       AND seq NOT IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT 1`,
      [JSON.stringify(busy)]
    )
  }

  nextForAi(busy: number[], vectorSpace: string): number | null {
    return this.firstSeq(
      `SELECT seq FROM items LEFT JOIN embeddings ON item_seq = seq
       WHERE binned_at IS NULL AND page <> 'pending' AND seq NOT IN (SELECT value FROM json_each(?))
       AND (ai = 'pending' OR (ai = 'ready' AND ? <> '' AND
         (item_seq IS NULL OR space <> ? OR embeddings.text_version <> items.text_version)))
       ORDER BY ai = 'pending' DESC, seq DESC LIMIT 1`,
      [JSON.stringify(busy), vectorSpace, vectorSpace]
    )
  }

  private firstSeq(sql: string, values: string[]): number | null {
    return (this.db.prepare(sql).get(...values) as { seq: number } | undefined)?.seq ?? null
  }

  private indexWords(row: ItemRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO item_words (rowid, title, note, summary, tags, artist, source, url, readable_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.seq, row.title, row.note, row.summary, (JSON.parse(row.tags) as string[]).join('\n'),
        row.artist, row.source, row.url, row.readable_text
      )
  }
}

function toItem(row: ItemRow, boardIds: string[]): Item {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    note: row.note,
    aiSummary: row.summary,
    readableText: row.readable_text,
    tags: JSON.parse(row.tags) as string[],
    colorsByDominance: JSON.parse(row.palette) as HexColor[],
    url: row.url,
    source: row.source,
    artist: row.artist,
    image: row.media_ext && `media://item/${row.id}`,
    thumb: row.media_ext && `media://thumb/${row.id}`,
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
    ai: row.ai,
    aiError: row.ai_error,
    boardIds
  }
}
