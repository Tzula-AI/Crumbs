import type { DatabaseSync } from 'node:sqlite'
import type { HideNotice } from '@shared/types'
import { tellingWords } from './writers'

const commonFrom = 5
const mostChecked = 10

export class ForgottenWords {
  private readonly forgotten: Set<string>
  private readonly common = new Map<string, boolean>()
  private readonly placesOf = new Map<string, number>()
  private places = 0

  constructor(
    private readonly db: DatabaseSync,
    private readonly seq: number,
    texts: readonly string[]
  ) {
    this.forgotten = tellingWords(texts.join(' '))
  }

  tells = (text: string): boolean => this.wordsIn(text).some((word) => !this.isCommon(word))

  leave(text: string): void {
    const words = this.wordsIn(text)
    if (words.length) this.places++
    for (const word of words) this.placesOf.set(word, (this.placesOf.get(word) ?? 0) + 1)
  }

  left(earlier: HideNotice['left']): HideNotice['left'] {
    const rareFirst = [...this.placesOf].sort(([, one], [, other]) => one - other).map(([word]) => word)
    return { words: [...new Set([...earlier.words, ...rareFirst])], places: Math.max(earlier.places, this.places) }
  }

  private wordsIn(text: string): string[] {
    return text ? [...tellingWords(text)].filter((word) => this.forgotten.has(word)) : []
  }

  private isCommon(word: string): boolean {
    const known = this.common.get(word)
    if (known !== undefined) return known
    const shown = this.db
      .prepare(
        `SELECT concat_ws(' ', summary, readable_text, local_text, spoken_text, (SELECT text FROM file_texts WHERE item_seq = seq)) AS text FROM items
         WHERE seq IN (SELECT rowid FROM shared_words WHERE shared_words MATCH ? AND rowid <> ? LIMIT ?)`
      )
      .all(`{summary readable_text} : "${word}"`, this.seq, mostChecked) as { text: string }[]
    const isCommon = shown.filter(({ text }) => tellingWords(text).has(word)).length >= commonFrom
    this.common.set(word, isCommon)
    return isCommon
  }
}
