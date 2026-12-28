import type { DatabaseSync } from 'node:sqlite'
import type { Item, Query, QueryResult } from '@shared/types'
import type { Enricher } from './ai/enricher'
import { colorCloseness, hexToLab, paletteCloseness, type Lab } from './colors'
import { mayLeave, type ItemRow, type Library } from './library'
import type { LocalSearch } from './local'
import { normalizeTag } from './text'
import type { Scored, Vectors } from './vectors'

export interface ChatSearch extends Pick<Query, 'text' | 'type' | 'nearColor' | 'boardId' | 'styleId'> {
  savedAfter?: number
  savedBefore?: number
}

interface Filter {
  scope: string
  where: string
  values: string[]
}

const defaultLimit = 100
const maxLimit = 5000
const queryVectorWaitMs = 1200
const relatedWordsWaitMs = 1500
const localVectorWaitMs = 1500
const questionVectorWaitMs = 5000
const chatVectorWaitMs = 2500
const rankFusionOffset = 60
const minMeaningScore = 0.24
const minAlikeScore = 0.4
const minLocalScore = 0.045
const localReach = 0.6
const minLookAlikeScore = 0.6
const minRelatedShare = 0.3
const minAlikeWithoutVectors = 0.2
const paletteWeight = 0.25
const columnWeights = '10, 6, 3, 5, 6, 2, 1.5, 1, 5'
const wordPattern = /[\p{L}\p{N}\p{M}]+/gu
const visible = 'binned_at IS NULL'
const binned = 'binned_at IS NOT NULL'
const everythingIn = (scope: string): Filter => ({ scope, where: scope, values: [] })
const everythingVisible = everythingIn(visible)
const everythingForAi = everythingIn(mayLeave)

const fillerWords = new Set(
  `a about all an and any are as at be been but by can did do does find for from get give had has have how i in is it its
   like me my of on one or please saved save show some something that the their them then there these they thing things
   this those to up was we were what when where which who why will with would you your`.split(/\s+/)
)

export class Search {
  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library,
    private readonly vectors: Vectors,
    private readonly enricher: Enricher,
    private readonly local: LocalSearch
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

    const byText = text ? await this.matchingText(text, filter) : []
    let ranked = byText
    if (color) {
      const byColor = this.closestInColor(color, filter)
      const inColor = new Set(byColor)
      const textHits = new Set(byText)
      ranked = text ? fuse([byText, byColor]).filter((seq) => inColor.has(seq) && textHits.has(seq)) : byColor
    }
    return { items: this.library.itemsInOrder(ranked.slice(offset, offset + limit)), total: ranked.length }
  }

  similar(id: string, limit: number): Item[] {
    const row = this.library.visibleRow(id)
    const others = this.newest(everythingVisible).filter((seq) => seq !== row.seq)
    const space = this.enricher.vectorSpace()
    const vector = this.vectors.get(space, row.seq)
    const lookAlikes = this.local.similarTo(row.seq, new Set(others)).filter(({ score }) => score >= minLookAlikeScore)
    const known = vector
      ? aboveNoise(this.vectors.closest(space, vector, others), minAlikeScore)
      : this.alikeByTagsAndColors(row)
    const alike = lookAlikes.length ? fuse([known, lookAlikes.map(({ seq }) => seq)]) : known
    return this.library.itemsInOrder(alike.slice(0, clamp(limit, 0, maxLimit)))
  }

  async forQuestion(question: string, limit: number): Promise<Item[]> {
    const [wanted, relatedWords, looks] = await Promise.all([
      this.enricher.queryVector(question, questionVectorWaitMs),
      this.enricher.wordsRelatedTo(question, questionVectorWaitMs),
      this.matchingLooks(question, questionVectorWaitMs, everythingForAi)
    ])
    const meaning = wanted
      ? this.vectors.closest(wanted.space, wanted.vector, this.newest(everythingForAi)).slice(0, limit)
      : []
    const words = this.matchingWords(question, 'any', everythingForAi)
    const related = this.relatedMatches(relatedWords ?? [], everythingForAi)
    return this.library.itemsInOrder(fuse([meaning.map(({ seq }) => seq), words, related, looks ?? []]).slice(0, limit))
  }

  async forChat(wanted: ChatSearch, limit: number): Promise<QueryResult> {
    const { scope, where, values } = filterFor(wanted)
    const filter: Filter = {
      scope,
      where: `${where} AND ${mayLeave} AND created_at >= CAST(? AS INTEGER) AND created_at < CAST(? AS INTEGER)`,
      values: [...values, String(wanted.savedAfter ?? 0), String(wanted.savedBefore ?? Number.MAX_SAFE_INTEGER)]
    }
    const color = wanted.nearColor ? hexToLab(wanted.nearColor) : null
    const allowed = color ? this.closestInColor(color, filter) : this.newest(filter)
    const text = (wanted.text ?? '').trim().slice(0, 500)
    let ranked = allowed
    if (text) {
      const [vector, looks] = await Promise.all([
        this.enricher.queryVector(text, chatVectorWaitMs),
        this.matchingLooks(text, localVectorWaitMs, filter)
      ])
      const closest = vector ? this.vectors.closest(vector.space, vector.vector, allowed).slice(0, limit) : []
      const isAllowed = new Set(allowed)
      const rankings = [closest.map(({ seq }) => seq), this.matchingWords(text, 'any', filter), looks ?? []]
      ranked = fuse(rankings).filter((seq) => isAllowed.has(seq))
    }
    const items = this.library.itemsInOrder(ranked.slice(0, limit)).filter((item) => this.library.mayAllLeave([item.id]))
    return { items, total: ranked.length }
  }

  newestItems(limit: number): Item[] {
    return this.library.itemsInOrder(this.newest(everythingForAi, limit))
  }

  private newest(filter: Filter, limit = -1, offset = 0): number[] {
    const rows = this.db
      .prepare(`SELECT seq FROM items WHERE ${filter.where} ORDER BY ${filter.scope === binned ? 'binned_at' : 'created_at'} DESC, seq DESC LIMIT ? OFFSET ?`)
      .all(...filter.values, limit, offset) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  private async matchingText(text: string, filter: Filter): Promise<number[]> {
    const [wanted, relatedWords, looks] = await Promise.all([
      this.enricher.queryVector(text, queryVectorWaitMs),
      this.enricher.wordsRelatedTo(text, relatedWordsWaitMs),
      this.matchingLooks(text, localVectorWaitMs, filter)
    ])
    const direct = this.matchingWords(text, 'all', filter)
    if (wanted) {
      const allowed = new Set(this.newest(filter))
      const closest = this.vectors.closest(wanted.space, wanted.vector, this.newest(everythingIn(filter.scope)))
      return fuse([direct, aboveNoise(closest, minMeaningScore).filter((seq) => allowed.has(seq)), looks ?? []])
    }
    if (looks?.length) return [...new Set([...fuse([direct, looks]), ...this.relatedMatches(relatedWords ?? [], filter)])]
    if (relatedWords) return [...new Set([...direct, ...this.relatedMatches(relatedWords, filter)])]
    return direct.length ? direct : this.matchingWords(text, 'any', filter)
  }

  private async matchingLooks(text: string, waitMs: number, filter: Filter): Promise<number[] | null> {
    const closest = await this.local.closestTo(text, waitMs, new Set(this.newest(everythingIn(filter.scope))))
    if (!closest?.length) return closest && []
    const allowed = new Set(this.newest(filter))
    const cutOff = Math.max(minLocalScore, closest[0].score * localReach)
    return closest.filter(({ seq, score }) => score >= cutOff && allowed.has(seq)).map(({ seq }) => seq)
  }

  private matchingWords(text: string, need: 'all' | 'any', filter: Filter): number[] {
    return this.bestMatches(wordQuery(text, need), filter).map(({ seq }) => seq)
  }

  private relatedMatches(words: string[], filter: Filter): number[] {
    const phrases = words.map((word) => (word.match(wordPattern) ?? []).join(' ')).filter(Boolean)
    if (!phrases.length) return []
    const anyPhrase = phrases.map((phrase) => `"${phrase}"`).join(' OR ')
    const matches = this.bestMatches(`{title note summary tags artist details} : (${anyPhrase})`, everythingIn(filter.scope))
    const allowed = new Set(this.newest(filter))
    return matches
      .filter(({ seq, score }) => allowed.has(seq) && score >= matches[0].score * minRelatedShare)
      .map(({ seq }) => seq)
  }

  private bestMatches(match: string, filter: Filter): Scored[] {
    if (!match) return []
    return this.db
      .prepare(
        `SELECT seq, -bm25(item_words, ${columnWeights}) AS score FROM item_words JOIN items ON seq = item_words.rowid
         WHERE item_words MATCH ? AND ${filter.where}
         ORDER BY score DESC, seq DESC`
      )
      .all(match, ...filter.values) as unknown as Scored[]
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
    const rows = this.db.prepare('SELECT seq, tags, palette FROM items WHERE binned_at IS NULL').all() as {
      seq: number
      tags: string
      palette: string
    }[]
    const wordsBySeq = new Map(rows.map(({ seq, tags }) => [seq, tagWords(JSON.parse(tags) as string[])]))
    const itemsWithWord = new Map<string, number>()
    for (const words of wordsBySeq.values()) {
      for (const word of words) itemsWithWord.set(word, (itemsWithWord.get(word) ?? 0) + 1)
    }
    const rarity = (words: string[]) =>
      words.reduce((sum, word) => sum + Math.log(1 + rows.length / itemsWithWord.get(word)!), 0)

    const own = wordsBySeq.get(row.seq)!
    const ownRarity = rarity([...own])
    const palette = JSON.parse(row.palette) as string[]
    return rows
      .filter(({ seq }) => seq !== row.seq)
      .map((other) => {
        const words = [...wordsBySeq.get(other.seq)!]
        const shared = rarity(words.filter((word) => own.has(word)))
        const tagScore = shared && shared / Math.sqrt(ownRarity * rarity(words))
        const colorScore = paletteCloseness(palette, JSON.parse(other.palette) as string[])
        return { seq: other.seq, score: tagScore + colorScore * paletteWeight }
      })
      .filter(({ score }) => score >= minAlikeWithoutVectors)
      .sort((one, other) => other.score - one.score || other.seq - one.seq)
      .map(({ seq }) => seq)
  }
}

function tagWords(tags: string[]): Set<string> {
  const words = tags.flatMap((tag) => tag.match(wordPattern) ?? [])
  return new Set(words.filter((word) => !fillerWords.has(word)))
}

export function wordQuery(text: string, need: 'all' | 'any'): string {
  const words = (text.match(wordPattern) ?? []).slice(0, 32)
  const telling = words.filter((word) => !fillerWords.has(word.toLowerCase()))
  const used = telling.length ? telling : words
  const terms = used.map((word, index) => (index === used.length - 1 ? `("${word}" OR "${word}"*)` : `"${word}"`))
  return terms.join(need === 'all' ? ' AND ' : ' OR ')
}

function filterFor(query: Query): Filter {
  const scope = query.isInBin ? binned : visible
  const conditions = [scope]
  const values: string[] = []
  if (query.type) {
    conditions.push('type = ?')
    values.push(query.type)
  }
  if (query.types?.length) {
    conditions.push('type IN (SELECT value FROM json_each(?))')
    values.push(JSON.stringify(query.types))
  }
  if (query.tag) {
    conditions.push('EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)')
    values.push(normalizeTag(query.tag))
  }
  if (query.boardId) {
    conditions.push('seq IN (SELECT item_seq FROM placements WHERE board_id = ?)')
    values.push(query.boardId)
  }
  if (query.styleId) {
    conditions.push('seq IN (SELECT item_seq FROM style_items WHERE style_id = ?)')
    values.push(query.styleId)
  }
  return { scope, where: conditions.join(' AND '), values }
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
  return [...scores].sort((one, other) => other[1] - one[1]).map(([seq]) => seq)
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : max
}
