import type { DatabaseSync } from 'node:sqlite'
import type { LeftWords } from './hidenotice'
import { tellingWords } from './writers'

const commonFrom = 5
const mostChecked = 10

export class ForgottenWords {
  private readonly forgotten: Set<string>
  private readonly common = new Map<string, boolean>()
  private readonly leftTogether = new Map<string, LeftWords>()

  constructor(
    private readonly db: DatabaseSync,
    private readonly seq: number,
    texts: readonly string[]
  ) {
    this.forgotten = tellingWords(texts.join(' '))
  }

  tells = (text: string): boolean => this.wordsIn(text).some((word) => !this.isCommon(word))

  leave(text: string): void {
    const words = this.wordsIn(text).sort()
    if (!words.length) return
    const key = words.join(' ')
    const together = this.leftTogether.get(key) ?? { words, places: 0 }
    together.places++
    this.leftTogether.set(key, together)
  }

  left(earlier: readonly LeftWords[]): LeftWords[] {
    const told = new Set(earlier.flatMap(({ words }) => words))
    return [...earlier, ...[...this.leftTogether.values()].filter(({ words }) => !words.some((word) => told.has(word)))]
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
