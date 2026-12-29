import type { DatabaseSync } from 'node:sqlite'
import type { Area, LocalSearchStatus, Settings } from '@shared/types'
import { RecentAnswers } from './answers'
import type { InstalledModels, LocalReader, PowerSource } from './contract'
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
  heard(seq: number, hasNews: boolean): void
}

const noDevice = 'This computer can not search by meaning.'

export class LocalSearch {
  private phase: Settings['localSearch'] = 'off'
  private receivedBytes = 0
  private installed: InstalledModels = 'none'
  private error = ''
  private installing: AbortController | null = null
  private installation: Promise<void> = Promise.resolve()
  private isStopped = false
  private readonly indexer: Indexer | null
  private readonly queryVectors = new RecentAnswers<Float32Array>()
  private readonly queryTopics = new RecentAnswers<Float32Array>()
  private readonly querySounds = new RecentAnswers<Float32Array | null>()

  constructor(private readonly parts: LocalSearchParts) {
    const { reader } = parts
    this.indexer = reader ? new Indexer({ ...parts, reader }) : null
  }

  get state(): Settings['localSearch'] {
    return this.phase
  }

  status(): LocalSearchStatus {
    const downloadBytes = this.parts.reader?.downloadBytes ?? 0
    const reading = this.phase === 'on' && this.indexer ? this.indexer.status() : { itemsLeft: 0, itemsFailed: 0, waitsForPower: false }
    return { state: this.phase, downloadBytes, receivedBytes: this.installed === 'all' ? downloadBytes : this.receivedBytes, ...reading, error: this.error }
  }

  async start(): Promise<void> {
    if (this.parts.reader && this.parts.settings.wantsLocalSearch()) await this.open(this.parts.reader)
  }

  async turnOn(): Promise<void> {
    const { reader, settings } = this.parts
    if (!reader) throw new Error(noDevice)
    settings.setWantsLocalSearch(true)
    if (this.phase === 'downloading' || (this.phase === 'on' && !this.error)) return
    this.indexer?.tryFailedAgain()
    await this.open(reader)
  }

  async turnOff(): Promise<void> {
    const { reader, settings, changed } = this.parts
    settings.setWantsLocalSearch(false)
    this.phase = 'off'
    this.error = ''
    this.receivedBytes = 0
    this.installed = 'none'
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

  soundsToHearFirst(): number[] {
    return this.indexer?.soundsToHearFirst() ?? []
  }

  get knowsAllText(): boolean {
    return this.readsText && (this.indexer?.knowsAllText ?? false)
  }

  async topicOf(words: string, waitMs: number): Promise<Float32Array | null> {
    const { reader } = this.parts
    return reader && this.canTellTopic(words) ? this.queryTopics.get(words.toLowerCase(), waitMs, () => reader.embedSearch(words)) : null
  }

  knownTopicOf(words: string): Float32Array | null | undefined {
    return this.canTellTopic(words) ? this.queryTopics.known(words.toLowerCase()) : null
  }

  async soundOf(words: string, waitMs: number): Promise<Float32Array | null> {
    const { reader } = this.parts
    return reader && this.canTellSound(words) ? this.querySounds.get(words.toLowerCase(), waitMs, () => reader.embedSound(words)) : null
  }

  knownSoundOf(words: string): Float32Array | null | undefined {
    return this.canTellSound(words) ? this.querySounds.known(words.toLowerCase()) : null
  }

  async closestInSound(sound: Float32Array, among: Iterable<number>): Promise<Found> {
    const { reader, scanner } = this.parts
    return reader && this.phase === 'on' ? scanner.closest('views', reader.versions.sound, sound, among, 'apart') : nothingFound
  }

  async soundsLike(seq: number, among: Iterable<number>): Promise<Found> {
    const { reader, scanner } = this.parts
    const own = reader && this.vector(seq) === undefined ? this.vector(seq, reader.versions.sound) : undefined
    return own ? scanner.closest('views', reader!.versions.sound, own, among) : nothingFound
  }

  async closestInTopic(topic: Float32Array, among: Iterable<number>): Promise<Found> {
    const { reader, scanner } = this.parts
    return reader && this.phase === 'on' ? scanner.closest('views', reader.versions.text, topic, among, 'equal') : nothingFound
  }

  async closest(meaning: Float32Array, among: Iterable<number>, parts: 'none' | 'apart'): Promise<Found> {
    const { reader, scanner } = this.parts
    return reader && this.phase === 'on' ? scanner.closest('views', reader.versions.look, meaning, among, parts) : nothingFound
  }

  async similarTo(seq: number, among: Iterable<number>): Promise<Found> {
    const own = this.vector(seq)
    return own ? this.closest(own, among, 'none') : nothingFound
  }

  areaOf(seq: number, part: number): Area | undefined {
    return this.placeOf(seq, part, 'look')
  }

  secondOf(seq: number, part: number): number | undefined {
    return this.placeOf<{ second: number }>(seq, part, 'sound')?.second
  }

  vector(seq: number, space = this.parts.reader?.versions.look): Float32Array | undefined {
    const { db, reader } = this.parts
    if (!reader || !space || this.phase !== 'on') return undefined
    const row = db.prepare(`SELECT format, vector FROM views WHERE item_seq = ? AND space = ? AND picture = '' AND part = 0`).get(seq, space) as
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

  private placeOf<T>(seq: number, part: number, space: 'look' | 'sound'): T | undefined {
    const row = this.parts.db
      .prepare(`SELECT area FROM views WHERE item_seq = ? AND space = ? AND picture = '' AND part = ? AND area <> ''`)
      .get(seq, this.parts.reader?.versions[space] ?? '', part) as { area: string } | undefined
    return row && (JSON.parse(row.area) as T)
  }

  private get readsText(): boolean {
    return this.installed === 'text' || this.installed === 'all'
  }

  private canTellSound(words: string): boolean {
    const { reader } = this.parts
    return this.phase === 'on' && this.installed === 'all' && reader !== undefined && words.length >= 2 && this.hasVectors(reader.versions.sound)
  }

  private canTellMeaning(words: string): boolean {
    const { reader } = this.parts
    return this.phase === 'on' && reader !== undefined && words.length >= 2 && this.hasVectors(reader.versions.look)
  }

  private canTellTopic(words: string): boolean {
    const { reader } = this.parts
    return this.phase === 'on' && this.readsText && reader !== undefined && words.length >= 2 && this.hasVectors(reader.versions.text)
  }

  private hasVectors(space: string): boolean {
    return this.parts.db.prepare('SELECT 1 FROM views WHERE space = ? LIMIT 1').get(space) !== undefined
  }

  private async open(reader: LocalReader): Promise<void> {
    const installed = await reader.installed()
    this.error = ''
    if (installed === 'none') this.phase = 'downloading'
    else this.beginReading(installed)
    if (installed !== 'all') this.install(reader)
  }

  private install(reader: LocalReader): void {
    const { changed } = this.parts
    const attempt = new AbortController()
    this.installing = attempt
    this.installation = reader
      .install((bytes) => (this.receivedBytes = bytes), attempt.signal)
      .then(
        () => {
          if (!attempt.signal.aborted) this.beginReading('all')
        },
        (error: unknown) => {
          if (attempt.signal.aborted) return
          if (this.phase === 'downloading') this.phase = 'off'
          this.error = error instanceof Error ? error.message : 'The download stopped. Try again.'
        }
      )
      .finally(() => {
        if (this.installing === attempt) this.installing = null
        if (!this.isStopped) changed()
      })
  }

  private beginReading(installed: InstalledModels): void {
    this.phase = 'on'
    this.error = ''
    this.installed = installed
    if (!this.isStopped) this.indexer?.start(installed)
  }
}
