import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { InstalledModels, LocalReader, PicturePart, PowerSource } from '../contract'
import { transaction } from '../database'
import type { Library } from '../library'
import type { MediaExt, MediaStore } from '../media'
import { Ledger, type Job, type Stage } from './ledger'
import { passagesOf, titleFromWords } from './passages'
import type { Scanner } from './scanner'
import { soundWindow, soundWords, titleFromSound } from './sound'

interface IndexerParts {
  db: DatabaseSync
  library: Library
  media: MediaStore
  reader: LocalReader
  scanner: Scanner
  power: PowerSource | undefined
  restShare: number
  retryAfterMs: readonly number[]
  changed(): void
  heard(seq: number, hasNews: boolean): void
}

const freshForMs = 60_000
const reportEveryMs = 5_000
const jobsAtOnce = 200
const soundsAtOnce = 20
const momentsPerPart = 10
const unreadable = 'This picture could not be read.'

export class Indexer {
  private readonly ledger: Ledger
  private readonly look: Stage
  private readonly words: Stage
  private readonly partsOfPictures: Stage
  private readonly text: Stage
  private readonly sound: Stage
  private stages: readonly Stage[]
  private hasReadAllText = false
  private isOn = false
  private working: Promise<void> | null = null
  private backlog: Job[] = []
  private readonly wanted = new Set<number>()
  private readonly waitingForWords = new Map<number, PromiseWithResolvers<void>>()
  private rest: { timer: NodeJS.Timeout; end: () => void } | null = null
  private retry: NodeJS.Timeout | undefined

  constructor(private readonly parts: IndexerParts) {
    const { db, library, reader, retryAfterMs, power } = parts
    this.ledger = new Ledger(db, library.now, retryAfterMs)
    this.look = { name: 'look', version: reader.versions.look }
    this.words = { name: 'words', version: reader.versions.words }
    this.partsOfPictures = { name: 'parts', version: reader.versions.parts }
    this.text = { name: 'text', version: reader.versions.text }
    this.sound = { name: 'sound', version: reader.versions.sound }
    this.stages = [this.look, this.words, this.partsOfPictures]
    power?.whenChanged(() => this.wake())
  }

  status(): { itemsLeft: number; itemsFailed: number; waitsForPower: boolean } {
    const itemsLeft = this.ledger.itemsLeft(this.stages)
    return { itemsLeft, itemsFailed: this.ledger.itemsFailed(), waitsForPower: itemsLeft > 0 && this.isOnBattery }
  }

  get knowsAllText(): boolean {
    return this.isOn && this.hasReadAllText
  }

  start(installed: InstalledModels): void {
    this.isOn = true
    this.stages = [
      this.look, this.words,
      ...(installed === 'pictures' ? [] : [this.text]),
      ...(installed === 'all' ? [this.sound] : []),
      this.partsOfPictures
    ]
    this.wake()
  }

  soundsToHearFirst(): number[] {
    if (!this.isOn || !this.stages.includes(this.sound)) return []
    if (!this.isOnBattery) return this.ledger.untried(this.sound)
    const fresh = this.ledger.savedAfter(this.parts.library.now() - freshForMs)
    return fresh.length ? this.ledger.untried(this.sound, fresh) : []
  }

  tryFailedAgain(): void {
    this.ledger.tryFailedAgain()
  }

  async stop(): Promise<void> {
    this.isOn = false
    clearTimeout(this.retry)
    this.rest?.end()
    for (const { resolve } of this.waitingForWords.values()) resolve()
    this.waitingForWords.clear()
    await this.working
  }

  wake(): void {
    if (!this.isOn) return
    this.backlog = []
    this.working ??= this.work().finally(() => {
      this.working = null
      if (this.isOn && this.next()) this.wake()
      else if (this.isOn) this.retryLater()
    })
    if (this.rest && this.urgent()) this.rest.end()
  }

  async untilWordsAreRead(seq: number): Promise<void> {
    if (!this.isOn || !this.ledger.isUntried(this.words, seq)) return
    const waiting = this.waitingForWords.get(seq) ?? Promise.withResolvers<void>()
    this.waitingForWords.set(seq, waiting)
    this.wanted.add(seq)
    this.wake()
    await waiting.promise
  }

  private get isOnBattery(): boolean {
    return this.parts.power?.isOnBattery() ?? false
  }

  private urgent(): Job | null {
    if (this.wanted.size) {
      const [asked] = this.ledger.next(this.words, 1, [...this.wanted])
      if (asked) return asked
    }
    const fresh = this.ledger.savedAfter(this.parts.library.now() - freshForMs)
    if (!fresh.length) return null
    for (const stage of this.stages) {
      const [job] = this.ledger.next(stage, 1, fresh)
      if (job) return job
    }
    return null
  }

  private next(): Job | null {
    const urgent = this.urgent()
    if (urgent || this.isOnBattery) return urgent
    for (const stage of this.backlog.length ? [] : this.stages) {
      this.backlog = this.ledger.next(stage, stage === this.sound ? soundsAtOnce : jobsAtOnce)
      if (stage === this.text) this.hasReadAllText ||= !this.backlog.length
      if (this.backlog.length) break
    }
    return this.backlog.shift() ?? null
  }

  private async work(): Promise<void> {
    const { library, restShare, changed } = this.parts
    let lastReport = performance.now()
    let hasNews = false
    await null
    while (this.isOn) {
      const job = this.next()
      if (!job) break
      const started = performance.now()
      await this.attempt(job)
      if (job.stage === this.sound && this.isOn) this.settleSound(job.seq)
      const isFresh = this.wanted.has(job.seq) || library.now() - job.createdAt < freshForMs
      this.settleWords(job.seq)
      hasNews = true
      if (isFresh || performance.now() - lastReport > reportEveryMs) {
        changed()
        lastReport = performance.now()
        hasNews = false
      }
      if (!isFresh) await this.restFor((performance.now() - started) * restShare)
    }
    if (hasNews && this.isOn) changed()
  }

  private async attempt(job: Job): Promise<void> {
    if (!this.isStillThere(job)) return
    this.ledger.begin(job)
    try {
      const save = await this.read(job)
      if (!this.isOn) return this.ledger.giveBack(job)
      if (!this.isStillThere(job)) return
      transaction(this.parts.db, () => {
        save()
        this.ledger.finish(job)
      })
      if (job.stage !== this.words) this.parts.scanner.changed(job.seq)
    } catch (error) {
      if (this.isOn) this.ledger.fail(job, error instanceof Error ? error.message : unreadable)
      else this.ledger.giveBack(job)
    }
  }

  private isStillThere({ stage, seq, picture }: Job): boolean {
    const { library } = this.parts
    const row = library.rowBySeq(seq)
    return row !== null && row.binned_at === null && (stage === this.sound || picture === '' || library.pagesOf(seq).some(({ key }) => key === picture))
  }

  private async read(job: Job): Promise<() => void> {
    if (job.stage === this.text) return this.readText(job)
    if (job.stage === this.sound) return this.hear(job)
    const { library, media, reader } = this.parts
    const picture = library.shownPicture(job.seq, { key: job.picture, ext: job.ext as MediaExt, thumbExt: '' })
    const bytes = await readFile(media.picturePath(job.id, picture))
    if (job.stage === this.words) return this.savingWords(job, await reader.readWords(bytes))
    if (job.stage === this.partsOfPictures) return this.savingViews(job, 'part > 0', await reader.lookAtParts(bytes))
    return this.savingViews(job, 'part = 0', [{ area: null, vector: await reader.lookAt(bytes) }])
  }

  private async readText(job: Job): Promise<() => void> {
    const { db, library, reader } = this.parts
    const row = library.rowBySeq(job.seq)!
    const passages = passagesOf(row, library.fileText(job.seq), library.markups.writtenOn(job.seq))
    const input = createHash('sha256').update(JSON.stringify([job.stage.version, passages])).digest('hex')
    if (this.ledger.inputOf(job) === input) return () => undefined
    const vectors = passages.length ? await reader.embedPassages(passages) : []
    return () => {
      db.prepare('DELETE FROM views WHERE item_seq = ? AND space = ?').run(job.seq, job.stage.version)
      const insert = db.prepare(`INSERT INTO views (item_seq, space, picture, part, format, vector) VALUES (?, ?, '', ?, 'i8', ?)`)
      vectors.forEach((vector, at) => insert.run(job.seq, job.stage.version, at, smallNumbers(vector)))
      this.ledger.setInput(job, input)
    }
  }

  private async hear({ seq, id, ext, picture }: Job): Promise<() => void> {
    const { db, library, media, reader } = this.parts
    const path = media.originalPath(id, ext)
    const known = library.rowBySeq(seq)!.duration_ms
    const durationMs = known || (await reader.durationOf(path))
    const part = Number(picture)
    const { moments, word, speech } = await reader.hear(path, soundWindow(part, durationMs))
    const first = part * momentsPerPart + 1
    return () => {
      if (!known) library.setDuration(seq, durationMs)
      db.prepare('INSERT OR REPLACE INTO sound_parts (item_seq, part, word, speech) VALUES (?, ?, ?, ?)').run(seq, part, word, speech)
      db.prepare('DELETE FROM views WHERE item_seq = ? AND space = ? AND (part = 0 OR part BETWEEN ? AND ?)').run(seq, this.sound.version, first, first + momentsPerPart - 1)
      const insert = db.prepare(`INSERT INTO views (item_seq, space, picture, part, area, format, vector) VALUES (?, ?, '', ?, ?, 'i8', ?)`)
      moments.slice(0, momentsPerPart).forEach(({ second, vector }, at) => insert.run(seq, this.sound.version, first + at, JSON.stringify({ second }), smallNumbers(vector)))
    }
  }

  private settleSound(seq: number): void {
    const { db, library, scanner, heard } = this.parts
    const row = library.rowBySeq(seq)
    if (!row || this.ledger.isUntried(this.sound, seq)) return
    const parts = db.prepare('SELECT word, speech FROM sound_parts WHERE item_seq = ? ORDER BY part').all(seq) as { word: string; speech: string }[]
    const words = soundWords(parts)
    const found = { sound_words: JSON.stringify(words), spoken_text: parts.map(({ speech }) => speech).filter(Boolean).join('\n') }
    const hasNews = found.sound_words !== row.sound_words || found.spoken_text !== row.spoken_text
    transaction(db, () => {
      this.saveWholeSound(seq)
      if (hasNews) library.applyChanges(seq, { ...found, title: titleFromSound(row, words), text_version: row.text_version + 1 })
    })
    scanner.changed(seq)
    heard(seq, hasNews)
  }

  private saveWholeSound(seq: number): void {
    const { db } = this.parts
    const rows = db.prepare('SELECT vector FROM views WHERE item_seq = ? AND space = ? AND part > 0').all(seq, this.sound.version) as { vector: Uint8Array }[]
    if (!rows.length) return
    const vectors = rows.map(({ vector }) => new Int8Array(vector.slice().buffer))
    const lengths = vectors.map((vector) => Math.hypot(...vector) || 1)
    const whole = Float32Array.from(vectors[0], (_, at) => vectors.reduce((sum, vector, one) => sum + vector[at] / lengths[one], 0))
    db.prepare(`INSERT OR REPLACE INTO views (item_seq, space, picture, part, format, vector) VALUES (?, ?, '', 0, 'i8', ?)`).run(seq, this.sound.version, smallNumbers(whole))
  }

  private savingViews({ seq, picture }: Job, replaced: 'part = 0' | 'part > 0', views: readonly { area: PicturePart['area'] | null; vector: Float32Array }[]): () => void {
    const { db } = this.parts
    return () => {
      db.prepare(`DELETE FROM views WHERE item_seq = ? AND picture = ? AND space NOT IN (?, ?) AND ${replaced}`).run(seq, picture, this.text.version, this.sound.version)
      const insert = db.prepare(`INSERT INTO views (item_seq, space, picture, part, area, format, vector) VALUES (?, ?, ?, ?, ?, 'i8', ?)`)
      views.forEach(({ area, vector }, at) => {
        insert.run(seq, this.look.version, picture, area ? at + 1 : 0, area ? JSON.stringify(area) : '', smallNumbers(vector))
      })
    }
  }

  private savingWords({ seq, picture }: Job, text: string): () => void {
    const { db, library } = this.parts
    return () => {
      db.prepare('INSERT OR REPLACE INTO picture_texts (item_seq, picture, text) VALUES (?, ?, ?)').run(seq, picture, text)
      const texts = db
        .prepare(
          `SELECT text FROM picture_texts LEFT JOIN pages ON pages.item_seq = picture_texts.item_seq AND key = picture
           WHERE picture_texts.item_seq = ? AND text <> '' ORDER BY coalesce(page, 0)`
        )
        .all(seq) as { text: string }[]
      const local_text = [...new Set(texts.map((row) => row.text))].join('\n\n')
      const row = library.rowBySeq(seq)
      if (row) library.applyChanges(seq, { local_text, title: titleFromWords(row, local_text) })
    }
  }

  private settleWords(seq: number): void {
    if (!this.wanted.has(seq) || this.ledger.isUntried(this.words, seq)) return
    this.wanted.delete(seq)
    this.waitingForWords.get(seq)?.resolve()
    this.waitingForWords.delete(seq)
  }

  private retryLater(): void {
    clearTimeout(this.retry)
    const at = this.ledger.nextRetryAt()
    if (at === null || this.isOnBattery) return
    this.retry = setTimeout(() => this.wake(), Math.max(0, at - this.parts.library.now()))
    this.retry.unref()
  }

  private async restFor(ms: number): Promise<void> {
    if (!this.isOn) return
    const { promise, resolve } = Promise.withResolvers<void>()
    this.rest = { timer: setTimeout(resolve, ms), end: resolve }
    await promise
    clearTimeout(this.rest.timer)
    this.rest = null
  }
}

function smallNumbers(vector: Float32Array): Uint8Array {
  const largest = vector.reduce((top, value) => Math.max(top, Math.abs(value)), 0) || 1
  return new Uint8Array(Int8Array.from(vector, (value) => Math.round((value / largest) * 127)).buffer)
}
