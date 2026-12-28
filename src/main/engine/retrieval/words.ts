import type { DatabaseSync } from 'node:sqlite'
import type { Audience, Filter } from './filter'

const columnWeights = '10, 6, 3, 5, 6, 2, 1.5, 1, 5'
const wordPattern = /[\p{L}\p{N}\p{M}]+/gu
const maxWords = 32
const minRelatedShare = 0.3
const indexFor: Record<Audience, string> = { person: 'item_words', outside: 'shared_words' }

const fillerWords = new Set(
  `a about all an and any are as at be been but by can did do does find for from get give had has have how i in is it its
   like me my of on one or please saved save show some something that the their them then there these they thing things
   this those to up was we were what when where which who why will with would you your`.split(/\s+/)
)

export class Words {
  constructor(private readonly db: DatabaseSync) {}

  matching(text: string, need: 'all' | 'any', filter: Filter): number[] {
    return this.best(wordQuery(text, need), filter).map(({ seq }) => seq)
  }

  related(words: readonly string[], filter: Filter): number[] {
    const phrases = words.map((word) => (word.match(wordPattern) ?? []).join(' ')).filter(Boolean)
    if (!phrases.length) return []
    const matches = this.best(`{title note summary tags artist details} : (${phrases.map((phrase) => `"${phrase}"`).join(' OR ')})`, filter)
    return matches.filter(({ score }) => score >= matches[0].score * minRelatedShare).map(({ seq }) => seq)
  }

  private best(match: string, { audience, where, values }: Filter): { seq: number; score: number }[] {
    if (!match) return []
    const index = indexFor[audience]
    return this.db
      .prepare(
        `SELECT seq, -bm25(${index}, ${columnWeights}) AS score FROM ${index} CROSS JOIN items ON seq = ${index}.rowid
         WHERE ${index} MATCH ? AND ${where} ORDER BY score DESC, seq DESC`
      )
      .all(match, ...values) as unknown as { seq: number; score: number }[]
  }
}

export function tellingWords(texts: readonly string[]): Set<string> {
  const words = texts.flatMap((text) => text.match(wordPattern) ?? [])
  return new Set(words.filter((word) => !fillerWords.has(word)))
}

export function searchedWords(text: string): string[] {
  const words = (text.match(wordPattern) ?? []).slice(0, maxWords)
  const telling = words.filter((word) => !fillerWords.has(word.toLowerCase()))
  return telling.length ? telling : words
}

function wordQuery(text: string, need: 'all' | 'any'): string {
  const used = searchedWords(text)
  const terms = used.map((word, index) => (index === used.length - 1 ? `("${word}" OR "${word}"*)` : `"${word}"`))
  return terms.join(need === 'all' ? ' AND ' : ' OR ')
}
