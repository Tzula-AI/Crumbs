import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { HexColor, Style, StyleSuggestion } from '@shared/types'
import type { Enricher } from './ai/enricher'
import { nameStyle, type StyleNaming } from './ai/style'
import { colorName } from './colornames'
import { sharedColors } from './colors'
import { transaction } from './database'
import { findGroups, lookCloseness, lookOf, type Groupable, type Look } from './grouping'
import { mayLeave, type ItemRow, type Library } from './library'
import type { LocalSearch } from './local'
import type { MediaStore } from './media'
import type { Privacy } from './privacy'
import { shorten } from './text'
import type { Vectors } from './vectors'
import { markName } from './groupnames'
import type { Writer } from './writers'

const dayMs = 24 * 60 * 60 * 1000

export const styleRules = {
  minItems: 8,
  minSpanMs: 3 * dayMs,
  checkEveryMs: 6 * 60 * 60 * 1000,
  minMsBetweenSuggestions: dayMs,
  laterMs: 7 * dayMs,
  maxConsideredItems: 400,
  maxNamingPictures: 9,
  sameGroupOverlap: 0.6,
  knownGroupOverlap: 0.4,
  sameLook: 0.6
} as const

interface StylesParts {
  db: DatabaseSync
  library: Library
  media: MediaStore
  vectors: Vectors
  privacy: Privacy
  enricher: Enricher
  local: LocalSearch
  changed(): void
}

interface SuggestionRow {
  id: string
  name: string
  description: string
  item_seqs: string
  look: string
  state: 'open' | 'accepted' | 'later' | 'never' | 'withdrawn'
  offered_at: number
  quiet_until: number
}

interface StyleRow {
  id: string
  suggested_name: string
  suggested_description: string
  named_from: string
}

interface LastCheck {
  checkedAt: number
  groups: number[][]
}

const maxCovers = 4
const neverChecked: LastCheck = { checkedAt: -Infinity, groups: [] }

export class Styles {
  private checking: Promise<void> | null = null
  private readonly declinedNow = new Set<string>()

  constructor(private readonly parts: StylesParts) {}

  list(): Style[] {
    const styles = this.parts.db.prepare('SELECT id FROM styles ORDER BY created_at, rowid').all() as { id: string }[]
    return styles.map(({ id }) => this.style(id)!)
  }

  listForAgents(): Style[] {
    const { db, library } = this.parts
    const styles = db.prepare('SELECT * FROM styles ORDER BY created_at, rowid').all() as unknown as StyleRow[]
    return styles.flatMap((row) => {
      const style = this.style(row.id, true)!
      if (!style.count && this.itemIds(row.id).length) return []
      const sources = JSON.parse(row.named_from) as string[]
      if (library.mayAllLeave(sources)) return [style]
      const seqs = db.prepare('SELECT item_seq FROM style_items WHERE style_id = ?').all(row.id) as { item_seq: number }[]
      const told = nameFromLook(lookOfRows(this.sharedRows(seqs.map(({ item_seq }) => item_seq))))
      return [
        {
          ...style,
          name: style.name === row.suggested_name ? told.name : style.name,
          description: style.description === row.suggested_description ? told.description : style.description
        }
      ]
    })
  }

  style(id: string, onlyShared = false): Style | null {
    const { db, library } = this.parts
    const style = db.prepare('SELECT id, name, description FROM styles WHERE id = ?').get(id) as
      | Pick<Style, 'id' | 'name' | 'description'>
      | undefined
    if (!style) return null
    const members = db
      .prepare(
        `SELECT items.id AS itemId, palette, media_ext FROM style_items JOIN items ON seq = item_seq
         WHERE style_id = ? AND ${onlyShared ? mayLeave : 'binned_at IS NULL'} ORDER BY created_at DESC, seq DESC`
      )
      .all(id) as { itemId: string; palette: string; media_ext: string }[]
    return {
      id: style.id,
      name: style.name,
      description: style.description,
      colors: sharedColors(members.map(({ palette }) => JSON.parse(palette) as HexColor[])),
      count: members.length,
      covers: members
        .filter(({ media_ext }) => media_ext)
        .slice(0, maxCovers)
        .map(({ itemId }) => library.thumbAddress(itemId))
    }
  }

  create(name: string, itemIds: readonly string[], writer: Writer = 'person'): Style {
    const { db, library } = this.parts
    const id = randomUUID()
    transaction(db, () => {
      db.prepare('INSERT INTO styles (id, name, description, created_at) VALUES (?, ?, ?, ?)').run(
        id, cleanName(name), '', library.now()
      )
      this.insertItems(id, itemIds)
      markName(db, 'styles', id, writer, itemIds)
    })
    return this.style(id)!
  }

  update(id: string, patch: { name?: string; description?: string }): Style {
    const style = this.requireStyle(id)
    const name = patch.name === undefined ? style.name : cleanName(patch.name)
    const description = patch.description === undefined ? style.description : shorten(patch.description, 500)
    const { db } = this.parts
    db.prepare('UPDATE styles SET name = ?, description = ? WHERE id = ?').run(name, description, id)
    if (name !== style.name) markName(db, 'styles', id, 'person', [])
    if (description !== style.description) db.prepare('UPDATE styles SET description_ai = 0 WHERE id = ?').run(id)
    return this.style(id)!
  }

  delete(id: string): void {
    this.parts.db.prepare('DELETE FROM styles WHERE id = ?').run(id)
  }

  rename(id: string, name: string, writer: Writer): void {
    this.update(id, { name })
    markName(this.parts.db, 'styles', id, writer, this.itemIds(id))
  }

  nameOf(id: string): string | undefined {
    return (this.parts.db.prepare('SELECT name FROM styles WHERE id = ?').get(id) as { name: string } | undefined)?.name
  }

  itemIds(id: string): string[] {
    const rows = this.parts.db.prepare('SELECT items.id FROM style_items JOIN items ON seq = item_seq WHERE style_id = ?').all(id) as { id: string }[]
    return rows.map((row) => row.id)
  }

  add(id: string, itemIds: readonly string[]): void {
    this.requireStyle(id)
    transaction(this.parts.db, () => this.insertItems(id, itemIds))
  }

  remove(id: string, itemIds: readonly string[]): void {
    this.parts.db
      .prepare(
        `DELETE FROM style_items WHERE style_id = ?
         AND item_seq IN (SELECT seq FROM items WHERE items.id IN (SELECT value FROM json_each(?)))`
      )
      .run(id, JSON.stringify(itemIds))
  }

  async suggestion(): Promise<StyleSuggestion | null> {
    await this.check()
    const open = this.openSuggestion()
    if (!open) return null
    const { row, seqs } = open
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      colors: (JSON.parse(row.look) as Look).colors,
      items: this.parts.library.itemsInOrder(seqs)
    }
  }

  accept(suggestionId: string, choice: { name: string; description: string; itemIds: readonly string[] }): Style {
    const { name, description, look } = this.requireOpen(suggestionId)
    if (!choice.itemIds.length) throw new Error('Choose at least one item.')
    const { namedFrom = [] } = JSON.parse(look) as Look
    const style = this.create(choice.name, choice.itemIds)
    const chosen = shorten(choice.description, 500)
    this.parts.db
      .prepare('UPDATE styles SET description = ?, description_ai = ?, suggested_name = ?, suggested_description = ?, named_from = ? WHERE id = ?')
      .run(chosen, chosen === description ? 1 : 0, name, description, JSON.stringify(namedFrom), style.id)
    if (style.name === name) markName(this.parts.db, 'styles', style.id, 'ai', namedFrom)
    this.close(suggestionId, 'accepted')
    return this.style(style.id)!
  }

  decline(suggestionId: string, how: 'later' | 'never'): void {
    if (how !== 'later' && how !== 'never') throw new Error('This choice could not be saved.')
    this.requireOpen(suggestionId)
    this.close(suggestionId, how, how === 'later' ? this.parts.library.now() + styleRules.laterMs : 0)
    this.declinedNow.add(suggestionId)
  }

  reopen(suggestionId: string): void {
    if (this.openSuggestion() || !this.declinedNow.delete(suggestionId)) throw new Error('This suggestion is no longer available.')
    this.close(suggestionId, 'open')
  }

  forget({ seq, id }: { seq: number; id: string }): void {
    const { db } = this.parts
    const isFromItem = `(? IN (SELECT item_seq FROM style_items WHERE style_id = styles.id) OR EXISTS (SELECT 1 FROM json_each(named_from) WHERE value = ?))`
    db.prepare(`UPDATE styles SET description = '' WHERE description_ai = 1 AND ${isFromItem}`).run(seq, id)
    db.prepare(`UPDATE styles SET suggested_name = '', suggested_description = '', named_from = '[]' WHERE ${isFromItem}`).run(seq, id)
    const offered = db
      .prepare(
        `UPDATE style_suggestions SET name = '', description = '', state = CASE state WHEN 'open' THEN 'withdrawn' ELSE state END,
           look = json_remove(json_set(look, '$.tags', json('[]')), '$.namedFrom')
         WHERE EXISTS (SELECT 1 FROM json_each(item_seqs) WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(look, '$.namedFrom') WHERE value = ?) RETURNING id`
      )
      .all(seq, id) as { id: string }[]
    for (const suggestion of offered) this.declinedNow.delete(suggestion.id)
  }

  check(): Promise<void> {
    this.checking ??= this.lookForGroups().finally(() => {
      this.checking = null
    })
    return this.checking
  }

  private async lookForGroups(): Promise<void> {
    const { db, library, changed } = this.parts
    const now = library.now()
    const last = this.lastCheck()
    const sinceLast = now - last.checkedAt
    if (sinceLast >= 0 && sinceLast < styleRules.checkEveryMs) return

    const candidates = this.itemsWithoutStyle()
    const groups = findGroups(candidates, styleRules.minItems)
    db.prepare(`INSERT OR REPLACE INTO settings (name, value) VALUES ('styleCheck', ?)`).run(
      JSON.stringify({ checkedAt: now, groups } satisfies LastCheck)
    )
    if (this.openSuggestion() || this.hasSuggestedSince(now - styleRules.minMsBetweenSuggestions)) return

    const bySeq = new Map(candidates.map((item) => [item.seq, item]))
    for (const group of groups) {
      const items = group.map((seq) => bySeq.get(seq)!)
      const times = items.map(({ createdAt }) => createdAt)
      const isSpread = Math.max(...times) - Math.min(...times) >= styleRules.minSpanMs
      const wasSeenBefore = last.groups.some((earlier) => jaccard(earlier, group) >= styleRules.sameGroupOverlap)
      const look = lookOf(items)
      if (!isSpread || !wasSeenBefore || this.isKnown(group, look, now)) continue

      const shared = this.sharedRows(group)
      const hiddenBefore = library.timesHidden
      const { name, description } = (await this.nameWithAi(shared)) ?? nameFromLook(lookOfRows(shared))
      if (library.timesHidden !== hiddenBefore) return
      look.namedFrom = shared.map(({ id }) => id)
      db.prepare(
        `INSERT INTO style_suggestions (id, name, description, item_seqs, look, state, offered_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`
      ).run(randomUUID(), name, description, JSON.stringify(group), JSON.stringify(look), now)
      changed()
      return
    }
  }

  private isKnown(group: readonly number[], look: Look, now: number): boolean {
    const isSettled = (this.parts.db.prepare('SELECT * FROM style_suggestions').all() as unknown as SuggestionRow[])
      .filter(({ state, quiet_until }) => state === 'accepted' || state === 'never' || (state === 'later' && quiet_until > now))
      .some((settled) => {
        const members = new Set(JSON.parse(settled.item_seqs) as number[])
        const shared = group.filter((seq) => members.has(seq)).length / group.length
        return shared >= styleRules.knownGroupOverlap || lookCloseness(look, JSON.parse(settled.look) as Look) >= styleRules.sameLook
      })
    return isSettled || this.looksOfStyles().some((style) => lookCloseness(look, style) >= styleRules.sameLook)
  }

  private looksOfStyles(): Look[] {
    const members = this.parts.db
      .prepare('SELECT style_id, seq, tags, palette FROM style_items JOIN items ON seq = item_seq WHERE binned_at IS NULL')
      .all() as { style_id: string; seq: number; tags: string; palette: string }[]
    return [...Map.groupBy(members, ({ style_id }) => style_id).values()].map((rows) =>
      lookOf(
        rows.map(({ seq, tags, palette }) => ({
          tags: JSON.parse(tags) as string[],
          colors: JSON.parse(palette) as HexColor[],
          look: this.parts.local.vector(seq)
        }))
      )
    )
  }

  private itemsWithoutStyle(): Groupable[] {
    const { db, vectors, enricher, local } = this.parts
    const space = enricher.vectorSpace()
    const rows = db
      .prepare(
        `SELECT seq, created_at, tags, palette FROM items
         WHERE binned_at IS NULL AND palette <> '[]' AND seq NOT IN (SELECT item_seq FROM style_items)
         ORDER BY created_at DESC, seq DESC LIMIT ?`
      )
      .all(styleRules.maxConsideredItems) as unknown as Pick<ItemRow, 'seq' | 'created_at' | 'tags' | 'palette'>[]
    return rows.map(({ seq, created_at, tags, palette }) => ({
      seq,
      createdAt: created_at,
      tags: JSON.parse(tags) as string[],
      colors: JSON.parse(palette) as HexColor[],
      vector: space ? vectors.get(space, seq) : undefined,
      look: local.vector(seq)
    }))
  }

  private sharedRows(group: readonly number[]): ItemRow[] {
    const { library } = this.parts
    return group.flatMap((seq) => library.rowBySeq(seq) ?? []).filter((row) => library.mayAllLeave([row.id]))
  }

  private async nameWithAi(shared: readonly ItemRow[]): Promise<StyleNaming | null> {
    const { library, media, privacy, enricher } = this.parts
    const client = enricher.client()
    if (!client || !shared.length) return null
    const pictured = shared.filter((row) => row.media_ext).slice(0, styleRules.maxNamingPictures)
    const { tags } = lookOfRows(shared)
    try {
      return await privacy.whileShared(shared.map(({ id }) => id), async (stopped) => {
        const pictures = await Promise.all(
          pictured.map(async (row) => {
            const { path, mime } = media.thumbFile(row.id, library.pictureOf(row, 0)!)
            return `data:${mime};base64,${(await readFile(path)).toString('base64')}`
          })
        )
        return nameStyle(client, pictures, tags.map(([tag]) => tag), stopped)
      })
    } catch {
      return null
    }
  }

  private openSuggestion(): { row: SuggestionRow; seqs: number[] } | null {
    const { db } = this.parts
    const row = db.prepare(`SELECT * FROM style_suggestions WHERE state = 'open'`).get() as SuggestionRow | undefined
    if (!row) return null
    const available = db
      .prepare(
        `SELECT seq FROM items WHERE seq IN (SELECT value FROM json_each(?)) AND binned_at IS NULL
         AND seq NOT IN (SELECT item_seq FROM style_items) ORDER BY created_at DESC, seq DESC`
      )
      .all(row.item_seqs) as { seq: number }[]
    if (available.length >= styleRules.minItems) {
      const seqs = available.map(({ seq }) => seq)
      return { row: this.withoutPrivateWords(row, seqs), seqs }
    }
    this.close(row.id, 'withdrawn')
    return null
  }

  private withoutPrivateWords(row: SuggestionRow, seqs: readonly number[]): SuggestionRow {
    const { db, library } = this.parts
    const look = JSON.parse(row.look) as Look
    if (look.namedFrom && library.mayAllLeave(look.namedFrom)) return row
    const shared = this.sharedRows(seqs)
    const renamed = {
      ...row,
      ...nameFromLook(lookOfRows(shared)),
      look: JSON.stringify({ ...look, namedFrom: shared.map(({ id }) => id) } satisfies Look)
    }
    db.prepare('UPDATE style_suggestions SET name = ?, description = ?, look = ? WHERE id = ?').run(
      renamed.name, renamed.description, renamed.look, row.id
    )
    return renamed
  }

  private requireOpen(id: string): SuggestionRow {
    const open = this.openSuggestion()
    if (open?.row.id !== id) throw new Error('This suggestion is no longer available.')
    return open.row
  }

  private close(id: string, state: SuggestionRow['state'], quietUntil = 0): void {
    this.parts.db.prepare('UPDATE style_suggestions SET state = ?, quiet_until = ? WHERE id = ?').run(state, quietUntil, id)
  }

  private hasSuggestedSince(time: number): boolean {
    return this.parts.db.prepare('SELECT 1 FROM style_suggestions WHERE offered_at > ?').get(time) !== undefined
  }

  private lastCheck(): LastCheck {
    const row = this.parts.db.prepare(`SELECT value FROM settings WHERE name = 'styleCheck'`).get() as { value: string } | undefined
    return row ? (JSON.parse(row.value) as LastCheck) : neverChecked
  }

  private insertItems(styleId: string, itemIds: readonly string[]): void {
    const insert = this.parts.db.prepare('INSERT OR IGNORE INTO style_items (style_id, item_seq) VALUES (?, ?)')
    for (const itemId of itemIds) insert.run(styleId, this.parts.library.visibleRow(itemId).seq)
  }

  private requireStyle(id: string): Style {
    const style = this.style(id)
    if (!style) throw new Error('This style no longer exists.')
    return style
  }
}

function lookOfRows(rows: readonly Pick<ItemRow, 'tags' | 'palette'>[]): Look {
  return lookOf(
    rows.map(({ tags, palette }) => ({ tags: JSON.parse(tags) as string[], colors: JSON.parse(palette) as HexColor[], look: undefined }))
  )
}

function nameFromLook({ tags, colors }: Look): StyleNaming {
  const top = tags.slice(0, 3).map(([tag]) => tag)
  const firstTwo = top.slice(0, 2)
  const words = firstTwo.some((tag) => tag.includes(' ')) ? top[0] : firstTwo.join(' ')
  const name = words || (colors.length ? colorName(colors[0]) : 'new style')
  const listed = top.length > 1 ? `${top.slice(0, -1).join(', ')} and ${top.at(-1)}` : top[0]
  return { name: name.charAt(0).toUpperCase() + name.slice(1), description: listed ? `Often tagged ${listed}.` : '' }
}

function jaccard(one: readonly number[], other: readonly number[]): number {
  const members = new Set(one)
  const shared = other.filter((seq) => members.has(seq)).length
  return shared / (one.length + other.length - shared)
}

function cleanName(name: string): string {
  const clean = shorten(String(name), 100)
  if (!clean) throw new Error('Give the style a name.')
  return clean
}
