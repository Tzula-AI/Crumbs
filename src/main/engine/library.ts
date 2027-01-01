import type { DatabaseSync } from 'node:sqlite'
import type { Size } from '@shared/capture'
import { commentsIn, type Mark } from '@shared/marks'
import type { AiState, ChatSubject, HexColor, Item, ItemPatch, ItemType } from '@shared/types'
import { transaction } from './database'
import { componentOf, detailWords } from './details'
import type { FileType } from './filetypes'
import { finishedPicture, Markups, type MarkupRow } from './markups'
import { mimeByExt, type MediaExt, type Picture, type StoredFiles, type StoredPicture } from './media'
import { normalizeTags } from './text'
import { allByAi, isAnotherText, noneByAi, rewritten, type Writer } from './writers'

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
  thumb_ext: MediaExt | ''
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
  sound_words: string
  spoken_text: string
  hides_part: 0 | 1
  is_being_marked: 0 | 1
  has_hide_notice: 0 | 1
  title_ai: string
  note_ai: string
  own_tags: string
}

type GivenField =
  | 'id' | 'type' | 'title' | 'title_edited' | 'note' | 'url' | 'source' | 'artist' | 'artwork_url' | 'ai' | 'ai_error' | 'page'
  | 'file_name' | 'duration_ms' | 'waveform' | 'component' | 'is_private' | 'created_at' | 'title_ai' | 'note_ai'

export type NewItem = Pick<ItemRow, GivenField> & {
  picture: Picture | null
  original: (FileType & { bytes: Uint8Array }) | null
}

interface PageRow {
  key: string
  ext: MediaExt
  thumb_ext: MediaExt | ''
  item_seq: number
  page: number
  width: number
  height: number
}

export type Written = Pick<ItemRow, 'title_edited' | 'title_ai' | 'note_ai' | 'tags_edited' | 'own_tags'>

type ItemChanges = Partial<Omit<ItemRow, 'seq' | 'id' | 'created_at'>>

const maxShownFileText = 20_000
const binLifetimeMs = 30 * 24 * 60 * 60 * 1000
export const mayLeave = 'binned_at IS NULL AND is_private = 0 AND is_being_marked = 0 AND items.id NOT IN (SELECT held_items.id FROM held_items)'

export class Library {
  readonly markups: Markups
  timesMarked = 0
  timesHidden = 0
  private readonly hidden = new Map<string, number>()

  constructor(
    private readonly db: DatabaseSync,
    readonly now: () => number
  ) {
    this.markups = new Markups(db)
    db.exec('CREATE TEMP TABLE held_items (id TEXT PRIMARY KEY)')
    transaction(db, () => {
      const missing = db.prepare('SELECT * FROM items WHERE is_private = 0 AND is_being_marked = 0 AND seq NOT IN (SELECT rowid FROM shared_words)').all()
      for (const row of missing as unknown as ItemRow[]) this.indexWords(row)
    })
  }

  hold(id: string): void {
    this.db.prepare('INSERT OR IGNORE INTO held_items (id) VALUES (?)').run(id)
    this.db.prepare('DELETE FROM shared_words WHERE rowid IN (SELECT seq FROM items WHERE id = ?)').run(id)
  }

  release(id: string): void {
    this.db.prepare('DELETE FROM held_items WHERE id = ?').run(id)
    const row = this.row(id)
    if (row) this.indexWords(row)
  }

  setBeingMarked(id: string, isBeingMarked: boolean): boolean {
    const row = this.row(id)
    if (!row || Boolean(row.is_being_marked) === isBeingMarked) return false
    this.change(row.seq, { is_being_marked: isBeingMarked ? 1 : 0 })
    return true
  }

  closeHideNotice(id: string): void {
    this.db.prepare('UPDATE items SET has_hide_notice = 0 WHERE id = ?').run(id)
  }

  timesHiddenIn(id: string): number {
    return this.hidden.get(id) ?? 0
  }

  insert({ picture, original, ...given }: NewItem): ItemRow {
    const values = {
      ...given,
      media_ext: picture?.ext ?? '',
      thumb_ext: picture?.thumbExt ?? '',
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      palette: JSON.stringify(picture?.palette ?? []),
      file_ext: original?.ext ?? '',
      mime: original?.mime ?? '',
      size_bytes: (original ?? picture)?.bytes.byteLength ?? 0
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

  keptRow(id: string): ItemRow {
    const row = this.row(id)
    if (!row) throw new Error('This item was deleted for good.')
    return row
  }

  mayAllLeave(ids: readonly string[]): boolean {
    const wanted = new Set(ids)
    const { count } = this.db
      .prepare(`SELECT count(*) AS count FROM items WHERE id IN (SELECT value FROM json_each(?)) AND ${mayLeave}`)
      .get(JSON.stringify([...wanted])) as { count: number }
    return count === wanted.size
  }

  areNotPrivate(ids: readonly string[]): boolean {
    const wanted = new Set(ids)
    const { count } = this.db
      .prepare('SELECT count(*) AS count FROM items WHERE id IN (SELECT value FROM json_each(?)) AND is_private = 0')
      .get(JSON.stringify([...wanted])) as { count: number }
    return count === wanted.size
  }

  shareable(ids: readonly string[]): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM items WHERE id IN (SELECT value FROM json_each(?)) AND ${mayLeave}`)
      .all(JSON.stringify(ids)) as { id: string }[]
    const allowed = new Set(rows.map(({ id }) => id))
    return [...new Set(ids)].filter((id) => allowed.has(id))
  }

  visibleItems(ids: readonly string[]): Item[] {
    const rows = this.db
      .prepare('SELECT seq, id FROM items WHERE id IN (SELECT value FROM json_each(?)) AND binned_at IS NULL')
      .all(JSON.stringify(ids)) as { seq: number; id: string }[]
    const seqById = new Map(rows.map(({ seq, id }) => [id, seq]))
    return this.itemsInOrder(ids.flatMap((id) => seqById.get(id) ?? []))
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
    const markups = Map.groupBy(this.markups.of(seqs), ({ item_seq }) => item_seq)
    const fileTexts = this.db
      .prepare('SELECT item_seq, substr(text, 1, ?) AS text FROM file_texts WHERE item_seq IN (SELECT value FROM json_each(?))')
      .all(maxShownFileText, wanted) as { item_seq: number; text: string }[]
    const noticeNames = new Map(rows.filter((row) => row.has_hide_notice).map(({ seq }) => [seq, this.ownNamesAround(seq)]))
    const fileTextBySeq = new Map(fileTexts.map(({ item_seq, text }) => [item_seq, text]))
    const rowBySeq = new Map(rows.map((row) => [row.seq, row]))
    return seqs.flatMap((seq) => {
      const row = rowBySeq.get(seq)
      return row ? [toItem(row, boards.get(seq) ?? [], styles.get(seq) ?? [], pages.get(seq) ?? [], markups.get(seq) ?? [], fileTextBySeq.get(seq) ?? '', noticeNames.get(seq) ?? [])] : []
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

  edit(id: string, patch: ItemPatch, aiWhenShared: Pick<ItemRow, 'ai' | 'ai_error'>, writer: Writer = 'person'): void {
    const row = this.visibleRow(id)
    const changes: ItemChanges = {}
    if (typeof patch.title === 'string') {
      const title = patch.title.trim().slice(0, 300)
      if (title && title !== row.title) Object.assign(changes, { title, title_edited: 1, title_ai: titleByAi(row, title, writer) })
    }
    if (typeof patch.note === 'string' && patch.note !== row.note) {
      Object.assign(changes, { note: patch.note, note_ai: rewritten(row.note, row.note_ai, patch.note, writer) })
    }
    if (Array.isArray(patch.tags)) {
      const tags = normalizeTags(patch.tags)
      const [before, own] = [row.tags, row.own_tags].map((list) => new Set(JSON.parse(list) as string[]))
      const own_tags = JSON.stringify(tags.filter((tag) => own.has(tag) || (writer === 'person' && !before.has(tag))))
      if (JSON.stringify(tags) !== row.tags) Object.assign(changes, { tags: JSON.stringify(tags), tags_edited: 1, own_tags })
    }
    if (Object.keys(changes).length) changes.text_version = row.text_version + 1
    if (typeof patch.isPrivate === 'boolean' && patch.isPrivate !== Boolean(row.is_private)) {
      changes.is_private = patch.isPrivate ? 1 : 0
      if (row.ai !== 'ready') Object.assign(changes, patch.isPrivate ? { ai: 'off', ai_error: '' } : aiWhenShared)
    }
    transaction(this.db, () => {
      this.applyChanges(row.seq, changes)
      if (changes.is_private) this.db.prepare('DELETE FROM embeddings WHERE item_seq = ?').run(row.seq)
    })
  }

  putBack(id: string, { title, note, tags }: Pick<ItemPatch, 'title' | 'note' | 'tags'>, was: Partial<Written>): void {
    const row = this.visibleRow(id)
    this.change(row.seq, {
      ...(title !== undefined && { title, title_edited: was.title_edited ?? 1, title_ai: was.title_ai ?? noneByAi }),
      ...(note !== undefined && { note, note_ai: was.note_ai ?? noneByAi }),
      ...(tags !== undefined && { tags: JSON.stringify(tags), tags_edited: was.tags_edited ?? 1, own_tags: was.own_tags ?? JSON.stringify(tags) }),
      text_version: row.text_version + 1
    })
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
    const original = this.originalPictureOf(row, page)
    return original && this.shownPicture(row.seq, original)
  }

  shownPicture(seq: number, original: StoredPicture): StoredPicture {
    const markup = this.markups.get(seq, original.key)
    return (markup && finishedPicture(markup)) ?? original
  }

  thumbAddress(id: string): string {
    return addressOf('thumb', id, 0, this.markups.get(this.row(id)!.seq, ''))
  }

  setMarkup(id: string, markup: Omit<MarkupRow, 'item_seq'>, forget?: (row: ItemRow) => void): MarkupRow | null {
    return transaction(this.db, () => {
      const row = this.keptRow(id)
      const before = this.markups.get(row.seq, markup.picture)
      if (markup.revision !== (before?.revision ?? 0) + 1) throw new Error('These marks changed somewhere else. Open the picture again.')
      this.markups.put({ item_seq: row.seq, ...markup })
      this.timesMarked++
      if (!forget) this.indexWords(row)
      else {
        this.timesHidden++
        this.hidden.set(id, this.timesHidden)
        forget(row)
      }
      return before
    })
  }

  pageSize(seq: number, page: number): Size {
    return this.db.prepare('SELECT width, height FROM pages WHERE item_seq = ? AND page = ?').get(seq, page) as unknown as Size
  }

  originalPictureOf(row: ItemRow, page: number): StoredPicture | null {
    if (page === 0) return row.media_ext ? { key: '', ext: row.media_ext, thumbExt: row.thumb_ext } : null
    const found = this.db.prepare('SELECT key, ext, thumb_ext AS thumbExt FROM pages WHERE item_seq = ? AND page = ?').get(row.seq, page)
    return (found as StoredPicture | undefined) ?? null
  }

  pagesOf(seq: number): (StoredPicture & { page: number })[] {
    return this.pageRows(JSON.stringify([seq])).map(({ page, key, ext, thumb_ext }) => ({ page, key, ext, thumbExt: thumb_ext }))
  }

  addPages(id: string, added: readonly { key: string; picture: Picture }[]): void {
    transaction(this.db, () => {
      const { seq } = this.visibleRow(id)
      const insert = this.db.prepare(
        `INSERT INTO pages (item_seq, page, key, ext, thumb_ext, width, height)
         VALUES (?, (SELECT coalesce(max(page), 0) + 1 FROM pages WHERE item_seq = ?), ?, ?, ?, ?, ?)`
      )
      for (const { key, picture } of added) insert.run(seq, seq, key, picture.ext, picture.thumbExt, picture.width, picture.height)
    })
  }

  ofSize(bytes: number): Pick<ItemRow, 'id' | 'media_ext' | 'file_ext' | 'binned_at'>[] {
    return this.db
      .prepare('SELECT id, media_ext, file_ext, binned_at FROM items WHERE size_bytes = ? ORDER BY binned_at IS NOT NULL')
      .all(bytes) as Pick<ItemRow, 'id' | 'media_ext' | 'file_ext' | 'binned_at'>[]
  }

  binnedSizes(): Set<number> {
    const rows = this.db.prepare('SELECT DISTINCT size_bytes FROM items WHERE binned_at IS NOT NULL').all() as Pick<ItemRow, 'size_bytes'>[]
    return new Set(rows.map(({ size_bytes }) => size_bytes))
  }

  moveToTop(id: string, at: number): void {
    this.db.prepare('UPDATE items SET created_at = max(created_at, min(?, ?)) WHERE id = ?').run(at, this.now(), id)
  }

  picturesWithoutSize(): { seq: number; id: string; ext: MediaExt }[] {
    return this.db
      .prepare(`SELECT seq, id, media_ext AS ext FROM items WHERE size_bytes = 0 AND media_ext <> ''`)
      .all() as { seq: number; id: string; ext: MediaExt }[]
  }

  nextUnreadFile(): Pick<ItemRow, 'seq' | 'id' | 'file_ext'> | null {
    const next = this.db
      .prepare(
        `SELECT seq, id, file_ext FROM items LEFT JOIN file_texts ON item_seq = seq
         WHERE type = 'file' AND file_ext <> '' AND item_seq IS NULL ORDER BY seq DESC LIMIT 1`
      )
      .get() as Pick<ItemRow, 'seq' | 'id' | 'file_ext'> | undefined
    return next ?? null
  }

  pictureWords(seq: number): string {
    const texts = this.db
      .prepare(
        `SELECT text FROM picture_texts LEFT JOIN pages ON pages.item_seq = picture_texts.item_seq AND key = picture
         WHERE picture_texts.item_seq = ? AND text <> '' ORDER BY coalesce(page, 0)`
      )
      .all(seq) as { text: string }[]
    return [...new Set(texts.map(({ text }) => text))].join('\n\n')
  }

  fileText(seq: number): string {
    const row = this.db.prepare('SELECT text FROM file_texts WHERE item_seq = ?').get(seq) as { text: string } | undefined
    return row?.text ?? ''
  }

  setFileText(seq: number, text: string): void {
    transaction(this.db, () => {
      const row = this.rowBySeq(seq)
      if (!row) return
      this.db.prepare('INSERT OR REPLACE INTO file_texts (item_seq, text) VALUES (?, ?)').run(seq, text)
      if (text) this.indexWords(row)
    })
  }

  setDuration(seq: number, durationMs: number): void {
    this.db.prepare('UPDATE items SET duration_ms = ? WHERE seq = ?').run(durationMs, seq)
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

  private ownNamesAround(seq: number): ChatSubject[] {
    return this.db
      .prepare(
        `SELECT 'board' AS kind, id, name FROM boards JOIN placements ON board_id = id WHERE item_seq = ? AND name_ai = 0
         UNION ALL SELECT 'style', id, name FROM styles JOIN style_items ON style_id = id WHERE item_seq = ? AND name_ai = 0`
      )
      .all(seq, seq) as unknown as ChatSubject[]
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
      for (const index of ['item_words', 'shared_words']) {
        this.db.prepare(`DELETE FROM ${index} WHERE rowid IN (SELECT seq FROM items WHERE ${where})`).run(...values)
      }
      this.db.prepare(`DELETE FROM items WHERE ${where}`).run(...values)
      return files
    })
  }

  private filesOf(where: string, ...values: (string | number)[]): StoredFiles[] {
    const rows = this.db
      .prepare(`SELECT seq, id, media_ext, thumb_ext, file_ext FROM items WHERE ${where}`)
      .all(...values) as unknown as Pick<ItemRow, 'seq' | 'id' | 'media_ext' | 'thumb_ext' | 'file_ext'>[]
    const seqs = rows.map(({ seq }) => seq)
    const pages = Map.groupBy(this.pageRows(JSON.stringify(seqs)), ({ item_seq }) => item_seq)
    const markups = Map.groupBy(this.markups.of(seqs), ({ item_seq }) => item_seq)
    return rows.map(({ seq, id, media_ext, thumb_ext, file_ext }) => ({
      id,
      pictures: [
        ...(media_ext ? [{ key: '', ext: media_ext, thumbExt: thumb_ext }] : []),
        ...(pages.get(seq) ?? []).map((page) => ({ key: page.key, ext: page.ext, thumbExt: page.thumb_ext })),
        ...(markups.get(seq) ?? []).flatMap((markup) => finishedPicture(markup) ?? [])
      ],
      originalExt: file_ext
    }))
  }

  private indexWords(row: ItemRow): void {
    const fileText = this.fileText(row.seq)
    const words = [
      row.title, [row.note, this.markups.writtenOn(row.seq)].filter(Boolean).join('\n'), row.summary, (JSON.parse(row.tags) as string[]).join('\n'), row.artist, row.source, row.url,
      [row.readable_text, row.local_text, row.spoken_text, fileText].filter(Boolean).join('\n'), detailWords(row)
    ]
    this.db.prepare(`UPDATE index_work SET version = '' WHERE item_seq = ? AND stage = 'text'`).run(row.seq)
    const isShared = !row.is_private && !row.is_being_marked && !this.db.prepare('SELECT 1 FROM held_items WHERE id = ?').get(row.id)
    for (const index of isShared ? ['item_words', 'shared_words'] : ['item_words']) {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO ${index} (rowid, title, note, summary, tags, artist, source, url, readable_text, details)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(row.seq, ...words)
    }
    if (!isShared) this.db.prepare('DELETE FROM shared_words WHERE rowid = ?').run(row.seq)
  }
}

function titleByAi(row: ItemRow, title: string, writer: Writer): string {
  if (writer === 'person' && isAnotherText(row.title, title)) return noneByAi
  return rewritten(row.title, row.title_edited ? row.title_ai : allByAi, title, writer)
}

function addressOf(kind: 'item' | 'thumb', id: string, page: number, markup: MarkupRow | null | undefined): string {
  const facts = [...(page ? [`page=${page}`] : []), ...(markup?.shown_key ? [`v=${markup.shown_key}`] : [])].join('&')
  return `media://${kind}/${id}${facts && `?${facts}`}`
}

function toItem(row: ItemRow, boardIds: string[], styleIds: string[], pages: PageRow[], markups: MarkupRow[], fileText: string, namesAround: ChatSubject[]): Item {
  const markupOf = (key: string) => markups.find(({ picture }) => picture === key)
  const pictures = [{ page: 0, key: '', width: row.width, height: row.height }, ...pages]
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    note: row.note,
    aiSummary: row.summary,
    readableText: [fileText || row.readable_text || row.local_text, row.spoken_text].filter(Boolean).join('\n\n'),
    soundWords: JSON.parse(row.sound_words) as string[],
    tags: JSON.parse(row.tags) as string[],
    colorsByDominance: JSON.parse(row.palette) as HexColor[],
    url: row.url,
    source: row.source,
    artist: row.artist,
    image: row.media_ext && addressOf('item', row.id, 0, markupOf('')),
    thumb: row.media_ext && addressOf('thumb', row.id, 0, markupOf('')),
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
    pages: pages.map(({ page, key, width, height }) => ({
      image: addressOf('item', row.id, page, markupOf(key)),
      thumb: addressOf('thumb', row.id, page, markupOf(key)),
      width,
      height
    })),
    comments: pictures.flatMap(({ page, key, ...size }) => commentsIn(JSON.parse(markupOf(key)?.marks ?? '[]') as Mark[], page, size)),
    component: componentOf(row),
    isPrivate: row.is_private === 1,
    hidesPart: row.hides_part === 1,
    isBeingMarked: row.is_being_marked === 1,
    hideNotice: row.has_hide_notice
      ? { title: row.title_edited ? row.title : '', note: row.note, tags: JSON.parse(row.own_tags) as string[], groups: namesAround }
      : null,
    binnedAt: row.binned_at
  }
}
