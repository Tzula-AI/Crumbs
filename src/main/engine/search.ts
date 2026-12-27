import type { DatabaseSync } from 'node:sqlite'
import type { Item, Query, QueryResult } from '@shared/types'
import type { Enricher } from './ai/enricher'
import { colorCloseness, hexToLab, paletteCloseness, type Lab } from './colors'
import type { ItemRow, Library } from './library'
import { normalizeTag } from './text'
import type { Scored, Vectors } from './vectors'

interface Filter {
  where: string
  values: string[]
}

const defaultLimit = 100
const maxLimit = 5000
const queryVectorWaitMs = 1200
const questionVectorWaitMs = 5000
const rankFusionOffset = 60
const minMeaningScore = 0.24
const minAlikeScore = 0.4
const minAlikeWithoutVectors = 0.2
const columnWeights = '10, 6, 3, 5, 6, 2, 1.5, 1'
const everythingVisible: Filter = { where: 'binned_at IS NULL', values: [] }

const fillerWords = new Set(
  `a about all an and any are as at be been but by can did do does find for from get give had has have how i in is it its
   like me my of on one or please saved save show some something that the their them then there these they thing things
   this those to was we were what when where which who why will with would you your`.split(/\s+/)
)

export class Search {
  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library,
    private readonly vectors: Vectors,
    private readonly enricher: Enricher
  ) {}

  async query(query: Query): Promise<QueryResult> {
    const limit = clamp(query.limit ?? defaultLimit, 0, maxLimit)
    const offset = clamp(query.offset ?? 0, 0, Number.MAX_SAFE_INTEGER)
    const text = (query.text ?? '').trim().slice(0, 500)
    const color = query.nearColor ? hexToLab(query.nearColor) : null
    if (query.nearColor && !color) throw new Error('This color could not be read.')
    const filter = filterFor(query)

    if (!text && !color) {
      const { total } = this.db
        .prepare(`SELECT count(*) AS total FROM items WHERE ${filter.where}`)
        .get(...filter.values) as { total: number }
      const seqs = this.newest(filter, limit, offset)
      return { items: this.library.itemsInOrder(seqs), total }
    }

    const wanted = text ? await this.enricher.queryVector(text, queryVectorWaitMs) : null
    const rankings: number[][] = []
    if (text) {
      const allowed = new Set(this.newest(filter))
      const meaning = wanted
        ? aboveNoise(this.vectors.closest(wanted.space, wanted.vector, this.newest(everythingVisible)), minMeaningScore)
        : []
      let words = this.matchingWords(text, 'all', filter)
      if (!wanted && !words.length) words = this.matchingWords(text, 'any', filter)
      rankings.push(words, meaning.filter((seq) => allowed.has(seq)))
    }
    let ranked = fuse(rankings)
    if (color) {
      const byColor = this.closestInColor(color, filter)
      const inColor = new Set(byColor)
      const textHits = new Set(ranked)
      ranked = text ? fuse([...rankings, byColor]).filter((seq) => inColor.has(seq) && textHits.has(seq)) : byColor
    }
    return { items: this.library.itemsInOrder(ranked.slice(offset, offset + limit)), total: ranked.length }
  }

  similar(id: string, limit: number): Item[] {
    const row = this.library.visibleRow(id)
    const others = this.newest(everythingVisible).filter((seq) => seq !== row.seq)
    const space = this.enricher.vectorSpace()
    const vector = this.vectors.get(space, row.seq)
    const alike = vector
      ? aboveNoise(this.vectors.closest(space, vector, others), minAlikeScore)
      : this.alikeByTagsAndColors(row)
    return this.library.itemsInOrder(alike.slice(0, clamp(limit, 0, maxLimit)))
  }

  async forQuestion(question: string, limit: number): Promise<Item[]> {
    const wanted = await this.enricher.queryVector(question, questionVectorWaitMs)
    const meaning = wanted
      ? this.vectors.closest(wanted.space, wanted.vector, this.newest(everythingVisible)).slice(0, limit)
      : []
    const words = this.matchingWords(question, 'any', everythingVisible)
    return this.library.itemsInOrder(fuse([meaning.map(({ seq }) => seq), words]).slice(0, limit))
  }

  newestItems(limit: number): Item[] {
    return this.library.itemsInOrder(this.newest(everythingVisible, limit))
  }

  private newest(filter: Filter, limit = -1, offset = 0): number[] {
    const rows = this.db
      .prepare(`SELECT seq FROM items WHERE ${filter.where} ORDER BY created_at DESC, seq DESC LIMIT ? OFFSET ?`)
      .all(...filter.values, limit, offset) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  private matchingWords(text: string, need: 'all' | 'any', filter: Filter): number[] {
    const match = wordQuery(text, need)
    if (!match) return []
    const rows = this.db
      .prepare(
        `SELECT seq FROM item_words JOIN items ON seq = item_words.rowid
         WHERE item_words MATCH ? AND ${filter.where}
         ORDER BY bm25(item_words, ${columnWeights}), seq DESC`
      )
      .all(match, ...filter.values) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  private closestInColor(color: Lab, filter: Filter): number[] {
    const rows = this.db.prepare(`SELECT seq, palette FROM items WHERE ${filter.where}`).all(...filter.values) as {
      seq: number
      palette: string
    }[]
    return rows
      .map(({ seq, palette }) => ({ seq, score: colorCloseness(JSON.parse(palette) as string[], color) }))
      .filter(({ score }) => score > 0)
      .sort((one, other) => other.score - one.score || other.seq - one.seq)
      .map(({ seq }) => seq)
  }

  private alikeByTagsAndColors(row: ItemRow): number[] {
    const tags = new Set(JSON.parse(row.tags) as string[])
    const palette = JSON.parse(row.palette) as string[]
    const rows = this.db
      .prepare('SELECT seq, tags, palette FROM items WHERE binned_at IS NULL AND seq <> ?')
      .all(row.seq) as { seq: number; tags: string; palette: string }[]
    return rows
      .map((other) => {
        const otherTags = JSON.parse(other.tags) as string[]
        const shared = otherTags.filter((tag) => tags.has(tag)).length
        const tagScore = shared / Math.max(1, tags.size + otherTags.length - shared)
        const colorScore = paletteCloseness(palette, JSON.parse(other.palette) as string[])
        return { seq: other.seq, score: tagScore * 0.7 + colorScore * 0.3 }
      })
      .filter(({ score }) => score >= minAlikeWithoutVectors)
      .sort((one, other) => other.score - one.score || other.seq - one.seq)
      .map(({ seq }) => seq)
  }
}

export function wordQuery(text: string, need: 'all' | 'any'): string {
  const words = (text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).slice(0, 32)
  const telling = words.filter((word) => !fillerWords.has(word.toLowerCase()))
  const used = telling.length ? telling : words
  const terms = used.map((word, index) => (index === used.length - 1 ? `("${word}" OR "${word}"*)` : `"${word}"`))
  return terms.join(need === 'all' ? ' AND ' : ' OR ')
}

function filterFor(query: Query): Filter {
  const conditions = [everythingVisible.where]
  const values: string[] = []
  if (query.type) {
    conditions.push('type = ?')
    values.push(query.type)
  }
  if (query.tag) {
    conditions.push('EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)')
    values.push(normalizeTag(query.tag))
  }
  if (query.boardId) {
    conditions.push('seq IN (SELECT item_seq FROM placements WHERE board_id = ?)')
    values.push(query.boardId)
  }
  return { where: conditions.join(' AND '), values }
}

function aboveNoise(scored: Scored[], floor: number): number[] {
  if (!scored.length) return []
  const typical = scored.reduce((sum, { score }) => sum + score, 0) / scored.length
  const cutOff = Math.max(floor, (scored[0].score + typical) / 2)
  return scored.filter(({ score }) => score >= cutOff).map(({ seq }) => seq)
}

function fuse(rankings: number[][]): number[] {
  const scores = new Map<number, number>()
  for (const ranking of rankings) {
    ranking.forEach((seq, rank) => scores.set(seq, (scores.get(seq) ?? 0) + 1 / (rankFusionOffset + rank)))
  }
  return [...scores].sort((one, other) => other[1] - one[1] || other[0] - one[0]).map(([seq]) => seq)
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : max
}
