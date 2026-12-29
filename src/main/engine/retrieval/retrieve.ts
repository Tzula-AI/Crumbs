import type { DatabaseSync } from 'node:sqlite'
import type { Item, MatchReason, QueryResult } from '@shared/types'
import type { Enricher } from '../ai/enricher'
import { colorCloseness, hexToLab, paletteCloseness, type Lab } from '../colors'
import { nothingFound, type Found } from '../indexing/scanner'
import type { ItemRow, Library } from '../library'
import type { LocalSearch } from '../local'
import type { Vectors } from '../vectors'
import { filterFor, type Audience, type Filter, type Wanted } from './filter'
import { Meanings, type Meaning } from './meaning'
import { placeFinder } from './places'
import { rank, type Ranked, type Sources } from './rank'
import type { Tuning } from './tuning'
import { searchedWords, tellingWords, Words } from './words'

interface Caller {
  audience: Audience
  waitMs: number
  isQuestion: boolean
  usesRelatedWords: boolean
}

export const callers = {
  person: { audience: 'person', waitMs: 0, isQuestion: false, usesRelatedWords: true },
  agent: { audience: 'outside', waitMs: 1500, isQuestion: false, usesRelatedWords: true },
  chat: { audience: 'outside', waitMs: 2500, isQuestion: true, usesRelatedWords: false },
  question: { audience: 'outside', waitMs: 5000, isQuestion: true, usesRelatedWords: true }
} as const satisfies Record<string, Caller>

interface RetrievalParts {
  db: DatabaseSync
  library: Library
  vectors: Vectors
  enricher: Enricher
  local: LocalSearch
  tuning: Tuning
  whenRanked?(wanted: Wanted, sources: Sources): void
  changed(): void
}

const defaultLimit = 100
const maxLimit = 5000
const maxTextLength = 500
const rankFusionOffset = 60
const minAlikeScore = 0.4
const minLookAlikeScore = 0.6
const minSoundAlikeScore = 0.5
const minAlikeWithoutVectors = 0.2
const paletteWeight = 0.25

export class Retrieval {
  private readonly words: Words
  private readonly meanings: Meanings

  constructor(private readonly parts: RetrievalParts) {
    this.words = new Words(parts.db)
    this.meanings = new Meanings(parts.enricher, parts.local, parts.changed)
  }

  async retrieve(wanted: Wanted, caller: Caller): Promise<QueryResult> {
    const limit = clamp(wanted.limit ?? defaultLimit, 0, maxLimit)
    const offset = clamp(wanted.offset ?? 0, 0, Number.MAX_SAFE_INTEGER)
    const text = (wanted.text ?? '').trim().slice(0, maxTextLength)
    const color = wanted.nearColor ? hexToLab(wanted.nearColor) : null
    if (wanted.nearColor && !color) throw new Error('This color could not be read.')
    const filter = filterFor(wanted, caller.audience)
    if (!text && !color) return this.newest(filter, limit, offset)

    const meaning = text ? await (caller.waitMs ? this.meanings.within(caller.waitMs, text, caller.usesRelatedWords) : this.meanings.soFar(text)) : null
    const sources = await this.sourcesFor(text, meaning, color, filter)
    this.parts.whenRanked?.(wanted, sources)
    const { order, reasons } = rank(sources, this.parts.tuning, caller.isQuestion ? limit : null)
    const shown = order.slice(offset, offset + limit)
    const items = this.parts.library.itemsInOrder(shown)
    return {
      items,
      total: order.length,
      reasons: this.explain(items, shown, reasons, sources, text),
      isPending: sources.isPending
    }
  }

  async similar(id: string, limit: number, { audience }: Pick<Caller, 'audience'>): Promise<Item[]> {
    const { library, vectors, enricher, local } = this.parts
    const row = library.visibleRow(id)
    const filter = filterFor({}, audience)
    const others = new Set(this.eligible(filter))
    if (!others.delete(row.seq)) return []
    const space = enricher.vectorSpace()
    const vector = vectors.get(space, row.seq)
    const [byLook, bySound, byMeaning] = await Promise.all([local.similarTo(row.seq, others), local.soundsLike(row.seq, others), vector ? vectors.closest(space, vector, others) : null])
    const lookAlikes = byLook.closest.filter(({ score }) => score >= minLookAlikeScore)
    const known = byMeaning ? aboveNoise(byMeaning, minAlikeScore) : this.alikeByTagsAndColors(row, filter)
    const soundAlikes = bySound.closest.filter(({ score }) => score >= minSoundAlikeScore)
    const sensed = [lookAlikes, soundAlikes].filter(({ length }) => length).map((found) => found.map(({ seq }) => seq))
    const alike = sensed.length ? fuse([known, ...sensed]) : known
    const stillAllowed = new Set(this.eligible(filter))
    if (!stillAllowed.has(row.seq)) return []
    return library.itemsInOrder(alike.filter((seq) => stillAllowed.has(seq)).slice(0, clamp(limit, 0, maxLimit)))
  }

  newestToShare(limit: number): Item[] {
    return this.newest(filterFor({}, 'outside'), limit, 0).items
  }

  stop(): void {
    this.meanings.stop()
  }

  private eligible({ where, values }: Filter): number[] {
    const rows = this.parts.db.prepare(`SELECT seq FROM items WHERE ${where}`).all(...values) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  private async sourcesFor(text: string, meaning: Meaning | null, color: Lab | null, filter: Filter): Promise<Sources> {
    const { vectors, local } = this.parts
    const { described = null, look = null, topic = null, sound = null, related = null, isPending = false } = meaning ?? {}
    const among = !described && !look && !topic && !sound ? [] : color ? this.closestInColor(color, filter) : this.eligible(filter)
    const found = await Promise.all([
      topic ? local.closestInTopic(topic, among) : nothingFound,
      look ? local.closest(look, among, 'apart') : nothingFound,
      sound ? local.closestInSound(sound, among) : nothingFound,
      described ? vectors.closest(described.space, described.vector, among) : nothingFound
    ])
    const allowed = among.length ? new Set(this.eligible(filter)) : null
    const [byTopic, byLook, bySound, byDescription] = found.map((one) => ({ ...one, closest: one.closest.filter(({ seq }) => allowed?.has(seq)) }))
    return {
      strict: text ? this.words.matching(text, 'all', filter) : [],
      loose: text ? this.words.matching(text, 'any', filter) : [],
      topic: byTopic,
      look: byLook,
      sound: bySound,
      described: byDescription,
      related: related ? this.words.related(related, filter) : [],
      colour: color && this.closestInColor(color, filter),
      hasText: text !== '',
      isUnderstood: described !== null || topic !== null || related !== null,
      isPending
    }
  }

  private explain(items: readonly Item[], shown: readonly number[], reasons: Ranked['reasons'], { look, sound }: Sources, text: string): QueryResult['reasons'] {
    const placesIn = placeFinder(searchedWords(text))
    const partOf = new Map(look.closest.filter(({ score, partScore }) => partScore - this.parts.tuning.partPenalty > score).map(({ seq, part }) => [seq, part]))
    const momentOf = new Map(sound.closest.map(({ seq, part }) => [seq, part]))
    return Object.fromEntries(
      items.map((item, at) => [
        item.id,
        (reasons.get(shown[at]) ?? []).map((by): MatchReason => {
          if (by === 'words') return { by, in: placesIn(item) }
          if (by === 'sound') return { by, second: this.parts.local.secondOf(shown[at], momentOf.get(shown[at])!) }
          const part = by === 'look' ? partOf.get(shown[at]) : undefined
          const area = part && this.parts.local.areaOf(shown[at], part)
          return area ? { by: 'look', area } : { by }
        })
      ])
    )
  }

  private newest(filter: Filter, limit: number, offset: number): QueryResult {
    const { total } = this.parts.db.prepare(`SELECT count(*) AS total FROM items WHERE ${filter.where}`).get(...filter.values) as { total: number }
    return { items: this.parts.library.itemsInOrder(this.allowed(filter, limit, offset)), total, reasons: {}, isPending: false }
  }

  private allowed({ where, values, newestFirst }: Filter, limit = -1, offset = 0): number[] {
    const rows = this.parts.db
      .prepare(`SELECT seq FROM items WHERE ${where} ORDER BY ${newestFirst} LIMIT ? OFFSET ?`)
      .all(...values, limit, offset) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  private closestInColor(color: Lab, { where, values }: Filter): number[] {
    const rows = this.parts.db.prepare(`SELECT seq, palette FROM items WHERE ${where}`).all(...values) as { seq: number; palette: string }[]
    return rows
      .map(({ seq, palette }) => ({ seq, score: colorCloseness(JSON.parse(palette) as string[], color) }))
      .filter(({ score }) => score > 0)
      .sort((one, other) => other.score - one.score || other.seq - one.seq)
      .map(({ seq }) => seq)
  }

  private alikeByTagsAndColors(row: ItemRow, { where, values }: Filter): number[] {
    const rows = this.parts.db.prepare(`SELECT seq, tags, palette FROM items WHERE ${where}`).all(...values) as {
      seq: number
      tags: string
      palette: string
    }[]
    const wordsBySeq = new Map(rows.map(({ seq, tags }) => [seq, tellingWords(JSON.parse(tags) as string[])]))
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

function aboveNoise({ closest, typical }: Found, floor: number): number[] {
  if (!closest.length) return []
  const cutOff = Math.max(floor, (closest[0].score + typical) / 2)
  return closest.filter(({ score }) => score >= cutOff).map(({ seq }) => seq)
}

function fuse(rankings: readonly number[][]): number[] {
  const scores = new Map<number, number>()
  for (const seqs of rankings) {
    seqs.forEach((seq, place) => scores.set(seq, (scores.get(seq) ?? 0) + 1 / (rankFusionOffset + place)))
  }
  return [...scores].sort((one, other) => other[1] - one[1]).map(([seq]) => seq)
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : max
}
