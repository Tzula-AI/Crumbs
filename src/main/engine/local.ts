import type { DatabaseSync } from 'node:sqlite'
import type { Area, LocalSearchStatus, Settings } from '@shared/types'
import { RecentAnswers } from './answers'
import type { LocalReader, PowerSource } from './contract'
import { Indexer } from './indexing/indexer'
import { nothingFound, type Found, type Scanner } from './indexing/scanner'
import type { Library } from './library'
import type { MediaStore } from './media'
import type { SettingsStore } from './settings'

interface LocalSearchParts {
  db: DatabaseSync
  library: Library
  media: MediaStore
  settings: SettingsStore
  scanner: Scanner
  reader: LocalReader | undefined
  power: PowerSource | undefined
  restShare: number
  retryAfterMs: readonly number[]
  changed(): void
}

const noDevice = 'This computer can not search by meaning.'

export class LocalSearch {
  private phase: Settings['localSearch'] = 'off'
  private receivedBytes = 0
  private error = ''
  private installing: AbortController | null = null
  private installation: Promise<void> = Promise.resolve()
  private isStopped = false
  private readonly indexer: Indexer | null
  private readonly queryVectors = new RecentAnswers<Float32Array>()

  constructor(private readonly parts: LocalSearchParts) {
    const { reader } = parts
    this.indexer = reader ? new Indexer({ ...parts, reader }) : null
  }

  get state(): Settings['localSearch'] {
    return this.phase
  }

  status(): LocalSearchStatus {
    const downloadBytes = this.parts.reader?.downloadBytes ?? 0
    const reading = this.phase === 'on' && this.indexer ? this.indexer.status() : { picturesLeft: 0, picturesFailed: 0, waitsForPower: false }
    return { state: this.phase, downloadBytes, receivedBytes: this.phase === 'on' ? downloadBytes : this.receivedBytes, ...reading, error: this.error }
  }

  async start(): Promise<void> {
    const { reader, settings } = this.parts
    if (!reader || !settings.wantsLocalSearch()) return
    if (await reader.isInstalled()) this.beginReading()
    else this.install()
  }

  async turnOn(): Promise<void> {
    const { reader, settings } = this.parts
    if (!reader) throw new Error(noDevice)
    settings.setWantsLocalSearch(true)
    if (this.phase !== 'off') return
    this.indexer?.tryFailedAgain()
    if (await reader.isInstalled()) this.beginReading()
    else this.install()
  }

  async turnOff(): Promise<void> {
    const { reader, settings, changed } = this.parts
    settings.setWantsLocalSearch(false)
    this.phase = 'off'
    this.error = ''
    this.receivedBytes = 0
    this.installing?.abort()
    const idle = this.indexer?.stop()
    await this.installation
    await reader?.uninstall()
    await idle
    changed()
  }

  wake(): void {
    if (this.phase === 'on' && !this.isStopped) this.indexer?.wake()
  }

  async wordsIn(id: string): Promise<string> {
    const { library } = this.parts
    const row = library.visibleRow(id)
    if (row.media_ext) await this.indexer?.untilWordsAreRead(row.seq)
    return library.row(id)?.local_text ?? ''
  }

  async meaningOf(words: string, waitMs: number): Promise<Float32Array | null> {
    const { reader } = this.parts
    return reader && this.canTellMeaning(words) ? this.queryVectors.get(words.toLowerCase(), waitMs, () => reader.embedText(words)) : null
  }

  knownMeaningOf(words: string): Float32Array | null | undefined {
    return this.canTellMeaning(words) ? this.queryVectors.known(words.toLowerCase()) : null
  }

  async closest(meaning: Float32Array, among: Iterable<number>, partPenalty: number | null): Promise<Found> {
    const { reader, scanner } = this.parts
    return reader && this.phase === 'on' ? scanner.closest('views', reader.versions.look, meaning, among, partPenalty) : nothingFound
  }

  async similarTo(seq: number, among: Iterable<number>): Promise<Found> {
    const own = this.vector(seq)
    return own ? this.closest(own, among, null) : nothingFound
  }

  areaOf(seq: number, part: number): Area | undefined {
    const row = this.parts.db.prepare(`SELECT area FROM views WHERE item_seq = ? AND picture = '' AND part = ? AND area <> ''`).get(seq, part) as { area: string } | undefined
    return row && (JSON.parse(row.area) as Area)
  }

  vector(seq: number): Float32Array | undefined {
    const { db, reader } = this.parts
    if (!reader || this.phase !== 'on') return undefined
    const row = db.prepare(`SELECT format, vector FROM views WHERE item_seq = ? AND space = ? AND picture = '' AND part = 0`).get(seq, reader.versions.look) as
      | { format: 'f32' | 'i8'; vector: Uint8Array }
      | undefined
    if (!row) return undefined
    const { buffer } = row.vector.slice()
    if (row.format === 'f32') return new Float32Array(buffer)
    const small = new Int8Array(buffer)
    const length = Math.hypot(...small) || 1
    return Float32Array.from(small, (value) => value / length)
  }

  async stop(): Promise<void> {
    this.isStopped = true
    this.installing?.abort()
    const idle = this.indexer?.stop()
    this.parts.reader?.close()
    await Promise.all([this.installation, idle])
  }

  private canTellMeaning(words: string): boolean {
    const { db, reader } = this.parts
    if (this.phase !== 'on' || !reader || words.length < 2) return false
    return db.prepare('SELECT 1 FROM views WHERE space = ? LIMIT 1').get(reader.versions.look) !== undefined
  }

  private install(): void {
    const { reader, changed } = this.parts
    const attempt = new AbortController()
    this.installing = attempt
    this.phase = 'downloading'
    this.error = ''
    this.installation = reader!
      .install((bytes) => (this.receivedBytes = bytes), attempt.signal)
      .then(
        () => {
          if (!attempt.signal.aborted) this.beginReading()
        },
        (error: unknown) => {
          if (attempt.signal.aborted) return
          this.phase = 'off'
          this.error = error instanceof Error ? error.message : 'The download stopped. Try again.'
        }
      )
      .finally(() => {
        if (this.installing === attempt) this.installing = null
        if (!this.isStopped) changed()
      })
  }

  private beginReading(): void {
    this.phase = 'on'
    this.error = ''
    if (!this.isStopped) this.indexer?.start()
  }
}
