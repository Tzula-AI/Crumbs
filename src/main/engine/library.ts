import type { DatabaseSync } from 'node:sqlite'
import type { AiState, HexColor, Item, ItemPatch, ItemType } from '@shared/types'
import { transaction } from './database'
import { componentOf, detailWords } from './details'
import type { FileType } from './filetypes'
import { mimeByExt, type MediaExt, type Picture, type StoredFiles, type StoredPicture } from './media'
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
  file_ext: string
  mime: string
  file_name: string
  size_bytes: number
  duration_ms: number
  waveform: string
  component: string
  is_private: 0 | 1
  local_text: string
  local_space: string
}

type GivenField =
  | 'id' | 'type' | 'title' | 'title_edited' | 'note' | 'url' | 'source' | 'artist' | 'artwork_url' | 'ai' | 'ai_error' | 'page'
  | 'file_name' | 'duration_ms' | 'waveform' | 'component' | 'is_private'

export type NewItem = Pick<ItemRow, GivenField> & {
  picture: Picture | null
  original: (FileType & { bytes: Uint8Array }) | null
}

interface PageRow extends StoredPicture {
  item_seq: number
  page: number
  width: number
  height: number
}

type ItemChanges = Partial<Omit<ItemRow, 'seq' | 'id' | 'created_at'>>

const binLifetimeMs = 30 * 24 * 60 * 60 * 1000
const mayLeave = 'binned_at IS NULL AND is_private = 0'

export class Library {
  constructor(
    private readonly db: DatabaseSync,
    readonly now: () => number
  ) {}

  insert({ picture, original, ...given }: NewItem): ItemRow {
    const values = {
      ...given,
      media_ext: picture?.ext ?? '',
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      palette: JSON.stringify(picture?.palette ?? []),
      file_ext: original?.ext ?? '',
      mime: original?.mime ?? '',
      size_bytes: (original ?? picture)?.bytes.byteLength ?? 0,
      created_at: this.now()
    }
    const names = Object.keys(values)
    return transaction(this.db, () => {
      this.db
        .prepare(`INSERT INTO items (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
        .run(...Object.values(values))
      const row = this.row(given.id)!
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

  mayAllLeave(ids: readonly string[]): boolean {
    const wanted = new Set(ids)
    const { count } = this.db
      .prepare(`SELECT count(*) AS count FROM items WHERE id IN (SELECT value FROM json_each(?)) AND ${mayLeave}`)
      .get(JSON.stringify([...wanted])) as { count: number }
    return count === wanted.size
  }

  itemsInOrder(seqs: readonly number[]): Item[] {
    if (!seqs.length) return []
    const wanted = JSON.stringify(seqs)
    const rows = this.db
      .prepare('SELECT * FROM items WHERE seq IN (SELECT value FROM json_each(?))')
      .all(wanted) as unknown as ItemRow[]
    const boards = this.groupsBySeq('SELECT item_seq, board_id AS id FROM placements', wanted)
    const styles = this.groupsBySeq('SELECT item_seq, style_id AS id FROM style_items', wanted)
    const pages = Map.groupBy(this.pageRows(wanted), ({ item_seq }) => item_seq)
    const rowBySeq = new Map(rows.map((row) => [row.seq, row]))
    return seqs.flatMap((seq) => {
      const row = rowBySeq.get(seq)
      return row ? [toItem(row, boards.get(seq) ?? [], styles.get(seq) ?? [], pages.get(seq) ?? [])] : []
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

  edit(id: string, patch: ItemPatch, aiWhenShared: Pick<ItemRow, 'ai' | 'ai_error'>): void {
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
    if (Object.keys(changes).length) changes.text_version = row.text_version + 1
    if (typeof patch.isPrivate === 'boolean' && patch.isPrivate !== Boolean(row.is_private)) {
      changes.is_private = patch.isPrivate ? 1 : 0
      if (row.ai !== 'ready') Object.assign(changes, patch.isPrivate ? { ai: 'off', ai_error: '' } : aiWhenShared)
    }
    this.change(row.seq, changes)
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

  removeExpired(): StoredFiles[] {
    return this.removeForever('binned_at < ?', this.now() - binLifetimeMs)
  }

  removeFromBin(ids: readonly string[]): StoredFiles[] {
    const wanted = JSON.stringify(ids)
    const outside = this.db
      .prepare('SELECT 1 FROM items WHERE id IN (SELECT value FROM json_each(?)) AND binned_at IS NULL')
      .get(wanted)
    if (outside) throw new Error('Move this to the bin first.')
    return this.removeForever('id IN (SELECT value FROM json_each(?))', wanted)
  }

  emptyBin(): StoredFiles[] {
    return this.removeForever('binned_at IS NOT NULL')
  }

  storedFiles(): StoredFiles[] {
    return this.filesOf('true')
  }

  count(): number {
    return (this.db.prepare('SELECT count(*) AS count FROM items WHERE binned_at IS NULL').get() as { count: number }).count
  }

  pictureOf(row: ItemRow, page: number): StoredPicture | null {
    if (page === 0) return row.media_ext ? { key: '', ext: row.media_ext } : null
    const found = this.db.prepare('SELECT key, ext FROM pages WHERE item_seq = ? AND page = ?').get(row.seq, page)
    return (found as StoredPicture | undefined) ?? null
  }

  pagesOf(seq: number): (StoredPicture & { page: number })[] {
    return this.pageRows(JSON.stringify([seq]))
  }

  addPages(id: string, added: readonly { key: string; picture: Picture }[]): void {
    transaction(this.db, () => {
      const { seq } = this.visibleRow(id)
      const insert = this.db.prepare(
        `INSERT INTO pages (item_seq, page, key, ext, width, height)
         VALUES (?, (SELECT coalesce(max(page), 0) + 1 FROM pages WHERE item_seq = ?), ?, ?, ?, ?)`
      )
      this.db.prepare(`UPDATE items SET local_space = '' WHERE seq = ?`).run(seq)
      for (const { key, picture } of added) insert.run(seq, seq, key, picture.ext, picture.width, picture.height)
    })
  }

  picturesWithoutSize(): { seq: number; id: string; ext: MediaExt }[] {
    return this.db
      .prepare(`SELECT seq, id, media_ext AS ext FROM items WHERE size_bytes = 0 AND media_ext <> ''`)
      .all() as { seq: number; id: string; ext: MediaExt }[]
  }

  setSize(seq: number, bytes: number): void {
    this.db.prepare('UPDATE items SET size_bytes = ? WHERE seq = ?').run(bytes, seq)
  }

  startedAt(): number {
    return (this.db.prepare(`SELECT value FROM settings WHERE name = 'libraryStartedAt'`).get() as { value: number }).value
  }

  setUnreadAi({ ai, ai_error }: Pick<ItemRow, 'ai' | 'ai_error'>, blockedByErrors: readonly string[]): void {
    this.db
      .prepare(
        `UPDATE items SET ai = ?, ai_error = ? WHERE is_private = 0
         AND (ai IN ('pending', 'off') OR (ai = 'failed' AND ai_error IN (SELECT value FROM json_each(?))))`
      )
      .run(ai, ai_error, JSON.stringify(blockedByErrors))
  }

  retryFailedAi(): void {
    this.db.prepare(`UPDATE items SET ai = 'pending', ai_error = '' WHERE ai = 'failed' AND is_private = 0`).run()
  }

  nextUnreadPage(busy: number[]): number | null {
    return this.firstSeq(
      `SELECT seq FROM items WHERE page = 'pending' AND ${mayLeave}
       AND seq NOT IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT 1`,
      [JSON.stringify(busy)]
    )
  }

  nextForAi(busy: number[], vectorSpace: string): number | null {
    return this.firstSeq(
      `SELECT seq FROM items LEFT JOIN embeddings ON item_seq = seq
       WHERE ${mayLeave} AND page <> 'pending' AND seq NOT IN (SELECT value FROM json_each(?))
       AND (ai = 'pending' OR (ai = 'ready' AND ? <> '' AND
         (item_seq IS NULL OR space <> ? OR embeddings.text_version <> items.text_version)))
       ORDER BY ai = 'pending' DESC, seq DESC LIMIT 1`,
      [JSON.stringify(busy), vectorSpace, vectorSpace]
    )
  }

  private firstSeq(sql: string, values: string[]): number | null {
    return (this.db.prepare(sql).get(...values) as { seq: number } | undefined)?.seq ?? null
  }

  private groupsBySeq(select: string, seqs: string): Map<number, string[]> {
    const rows = this.db
      .prepare(`${select} WHERE item_seq IN (SELECT value FROM json_each(?)) ORDER BY rowid`)
      .all(seqs) as { item_seq: number; id: string }[]
    const groups = new Map<number, string[]>()
    for (const { item_seq, id } of rows) {
      const ids = groups.get(item_seq)
      if (ids) ids.push(id)
      else groups.set(item_seq, [id])
    }
    return groups
  }

  private pageRows(seqs: string): PageRow[] {
    return this.db
      .prepare('SELECT * FROM pages WHERE item_seq IN (SELECT value FROM json_each(?)) ORDER BY item_seq, page')
      .all(seqs) as unknown as PageRow[]
  }

  private removeForever(where: string, ...values: (string | number)[]): StoredFiles[] {
    return transaction(this.db, () => {
      const files = this.filesOf(where, ...values)
      this.db.prepare(`DELETE FROM item_words WHERE rowid IN (SELECT seq FROM items WHERE ${where})`).run(...values)
      this.db.prepare(`DELETE FROM items WHERE ${where}`).run(...values)
      return files
    })
  }

  private filesOf(where: string, ...values: (string | number)[]): StoredFiles[] {
    const rows = this.db
      .prepare(`SELECT seq, id, media_ext, file_ext FROM items WHERE ${where}`)
      .all(...values) as unknown as Pick<ItemRow, 'seq' | 'id' | 'media_ext' | 'file_ext'>[]
    const pages = Map.groupBy(this.pageRows(JSON.stringify(rows.map(({ seq }) => seq))), ({ item_seq }) => item_seq)
    return rows.map(({ seq, id, media_ext, file_ext }) => ({
      id,
      pictures: [...(media_ext ? [{ key: '', ext: media_ext }] : []), ...(pages.get(seq) ?? [])],
      originalExt: file_ext
    }))
  }

  private indexWords(row: ItemRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO item_words (rowid, title, note, summary, tags, artist, source, url, readable_text, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.seq, row.title, row.note, row.summary, (JSON.parse(row.tags) as string[]).join('\n'),
        row.artist, row.source, row.url, [row.readable_text, row.local_text].filter(Boolean).join('\n'), detailWords(row)
      )
  }
}

function toItem(row: ItemRow, boardIds: string[], styleIds: string[], pages: PageRow[]): Item {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    note: row.note,
    aiSummary: row.summary,
    readableText: row.readable_text || row.local_text,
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
    boardIds,
    styleIds,
    media: row.file_ext && `media://media/${row.id}`,
    mime: row.mime || (row.media_ext && mimeByExt[row.media_ext]),
    fileName: row.file_name,
    sizeBytes: row.size_bytes,
    durationMs: row.duration_ms,
    waveform: JSON.parse(row.waveform) as number[],
    pages: pages.map(({ page, width, height }) => ({
      image: `media://item/${row.id}?page=${page}`,
      thumb: `media://thumb/${row.id}?page=${page}`,
      width,
      height
    })),
    component: componentOf(row),
    isPrivate: row.is_private === 1,
    binnedAt: row.binned_at
  }
}
