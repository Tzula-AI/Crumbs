import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { LocalSearchStatus, Settings } from '@shared/types'
import { RecentAnswers } from './answers'
import type { LocalReader } from './contract'
import { transaction } from './database'
import type { Library } from './library'
import type { MediaStore } from './media'
import type { SettingsStore } from './settings'
import type { Scored } from './vectors'

interface LocalSearchParts {
  db: DatabaseSync
  library: Library
  media: MediaStore
  settings: SettingsStore
  reader: LocalReader | undefined
  restShare: number
  changed(): void
}

interface Unread {
  seq: number
  created_at: number
}

const freshForMs = 60_000
const backlogReportMs = 5_000
const maxTries = 2
const noDevice = 'This computer can not search by meaning.'

export class LocalSearch {
  private phase: Settings['localSearch'] = 'off'
  private receivedBytes = 0
  private error = ''
  private installing: AbortController | null = null
  private installation: Promise<void> = Promise.resolve()
  private reading: Promise<void> | null = null
  private isStopped = false
  private readonly tries = new Map<number, number>()
  private readonly wanted = new Set<number>()
  private readonly waitingForWords = new Map<number, PromiseWithResolvers<void>>()
  private readonly queryVectors = new RecentAnswers<Float32Array>()
  private rest: { timer: NodeJS.Timeout; end: () => void } | null = null
  private loaded: Map<number, Float32Array[]> | null = null

  constructor(private readonly parts: LocalSearchParts) {}

  get state(): Settings['localSearch'] {
    return this.phase
  }

  status(): LocalSearchStatus {
    const { reader } = this.parts
    return {
      state: this.phase,
      downloadBytes: reader?.downloadBytes ?? 0,
      receivedBytes: this.phase === 'on' ? (reader?.downloadBytes ?? 0) : this.receivedBytes,
      picturesLeft: this.phase === 'on' ? this.countUnread() : 0,
      error: this.error
    }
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
    this.endWaits()
    await this.installation
    await reader?.uninstall()
    await this.reading
    changed()
  }

  wake(): void {
    if (this.phase !== 'on' || this.isStopped) return
    this.reading ??= this.readAll().finally(() => {
      this.reading = null
      if (this.phase === 'on' && !this.isStopped && this.nextUnread(false)) this.wake()
    })
    if (this.rest && this.nextUnread(true)) this.rest.end()
  }

  async wordsIn(id: string): Promise<string> {
    const { library } = this.parts
    const row = library.visibleRow(id)
    if (this.phase === 'on' && row.media_ext && row.local_space !== this.parts.reader?.space) {
      const waiting = this.waitingForWords.get(row.seq) ?? Promise.withResolvers<void>()
      this.waitingForWords.set(row.seq, waiting)
      this.wanted.add(row.seq)
      this.wake()
      await waiting.promise
    }
    return library.row(id)?.local_text ?? ''
  }

  async meaningOf(words: string, waitMs: number): Promise<Float32Array | null> {
    const { reader } = this.parts
    return reader && this.canTellMeaning(words) ? this.queryVectors.get(words.toLowerCase(), waitMs, () => reader.embedText(words)) : null
  }

  knownMeaningOf(words: string): Float32Array | null | undefined {
    return this.canTellMeaning(words) ? this.queryVectors.known(words.toLowerCase()) : null
  }

  closest(meaning: Float32Array, among: ReadonlySet<number>): Scored[] {
    return this.phase === 'on' ? this.score(meaning, among) : []
  }

  similarTo(seq: number, among: ReadonlySet<number>): Scored[] {
    const own = this.vector(seq)
    return own ? this.score(own, among).filter((other) => other.seq !== seq) : []
  }

  vector(seq: number): Float32Array | undefined {
    return this.phase === 'on' ? this.vectors().get(seq)?.[0] : undefined
  }

  async stop(): Promise<void> {
    this.isStopped = true
    this.installing?.abort()
    this.endWaits()
    this.parts.reader?.close()
    await Promise.all([this.installation, this.reading])
  }

  private canTellMeaning(words: string): boolean {
    return this.phase === 'on' && words.length >= 2 && this.vectors().size > 0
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
    this.tries.clear()
    this.wake()
  }

  private async readAll(): Promise<void> {
    const { library, restShare, changed } = this.parts
    let lastReport = performance.now()
    let hasNews = false
    await null
    while (this.phase === 'on' && !this.isStopped) {
      const next = this.nextUnread(false)
      if (!next) break
      const started = performance.now()
      await this.read(next.seq)
      const isFresh = this.wanted.delete(next.seq) || library.now() - next.created_at < freshForMs
      hasNews = true
      if (isFresh || performance.now() - lastReport > backlogReportMs) {
        changed()
        lastReport = performance.now()
        hasNews = false
      }
      if (!isFresh) await this.restFor((performance.now() - started) * restShare)
    }
    if (hasNews && !this.isStopped) changed()
  }

  private async read(seq: number): Promise<void> {
    const { db, library, media, reader } = this.parts
    const row = library.rowBySeq(seq)
    if (!row?.media_ext) return
    const pages = [{ page: 0, key: '', ext: row.media_ext }, ...library.pagesOf(seq)]
    try {
      const results: { page: number; vector: Float32Array; text: string }[] = []
      for (const { page, key, ext } of pages) {
        const bytes = await readFile(media.picturePath(row.id, { key, ext }))
        results.push({ page, ...(await reader!.readPicture(bytes)) })
      }
      const latest = library.rowBySeq(seq)
      if (this.phase !== 'on' || this.isStopped || !latest || library.pagesOf(seq).length !== pages.length - 1) return
      const text = [...new Set(results.map((result) => result.text).filter(Boolean))].join('\n\n')
      transaction(db, () => {
        db.prepare('DELETE FROM local_vectors WHERE item_seq = ?').run(seq)
        const insert = db.prepare('INSERT INTO local_vectors (item_seq, page, vector) VALUES (?, ?, ?)')
        for (const { page, vector } of results) insert.run(seq, page, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength))
        library.applyChanges(seq, { local_text: text, local_space: reader!.space })
      })
      this.loaded?.set(seq, results.map(({ vector }) => vector))
    } catch {
      if (this.phase !== 'on' || this.isStopped) return
      const tries = (this.tries.get(seq) ?? 0) + 1
      this.tries.set(seq, tries)
      if (tries < maxTries) return
      if (library.rowBySeq(seq)) library.change(seq, { local_space: reader!.space })
    }
    this.waitingForWords.get(seq)?.resolve()
    this.waitingForWords.delete(seq)
  }

  private nextUnread(onlyUrgent: boolean): Unread | null {
    const { db, library, reader } = this.parts
    const next = db
      .prepare(
        `SELECT seq, created_at FROM items WHERE ${unreadPictures} AND (? = 0 OR created_at > ? OR seq IN (SELECT value FROM json_each(?)))
         ORDER BY seq IN (SELECT value FROM json_each(?)) DESC, seq DESC LIMIT 1`
      )
      .get(reader!.space, onlyUrgent ? 1 : 0, library.now() - freshForMs, JSON.stringify([...this.wanted]), JSON.stringify([...this.wanted]))
    return (next as Unread | undefined) ?? null
  }

  private countUnread(): number {
    const { db, reader } = this.parts
    const { count } = db.prepare(`SELECT count(*) AS count FROM items WHERE ${unreadPictures}`).get(reader!.space) as { count: number }
    return count
  }

  private vectors(): Map<number, Float32Array[]> {
    if (this.loaded) return this.loaded
    const { db, reader } = this.parts
    this.loaded = new Map()
    const rows = db
      .prepare('SELECT item_seq, vector FROM local_vectors JOIN items ON seq = item_seq WHERE local_space = ? ORDER BY item_seq, local_vectors.page')
      .iterate(reader!.space) as Iterable<unknown> as Iterable<{ item_seq: number; vector: Uint8Array }>
    for (const { item_seq, vector } of rows) {
      const numbers = new Float32Array(vector.slice().buffer)
      const known = this.loaded.get(item_seq)
      if (known) known.push(numbers)
      else this.loaded.set(item_seq, [numbers])
    }
    return this.loaded
  }

  private score(wanted: Float32Array, among: ReadonlySet<number>): Scored[] {
    const scored: Scored[] = []
    for (const [seq, pages] of this.vectors()) {
      if (!among.has(seq)) continue
      let best = -1
      for (const page of pages) {
        let sum = 0
        for (let at = 0; at < page.length; at++) sum += page[at] * wanted[at]
        best = Math.max(best, sum)
      }
      scored.push({ seq, score: best })
    }
    return scored.sort((one, other) => other.score - one.score)
  }

  private async restFor(ms: number): Promise<void> {
    if (this.phase !== 'on' || this.isStopped) return
    const { promise, resolve } = Promise.withResolvers<void>()
    this.rest = { timer: setTimeout(resolve, ms), end: resolve }
    await promise
    clearTimeout(this.rest.timer)
    this.rest = null
  }

  private endWaits(): void {
    this.rest?.end()
    for (const { resolve } of this.waitingForWords.values()) resolve()
    this.waitingForWords.clear()
  }
}

const unreadPictures = `binned_at IS NULL AND media_ext <> '' AND type <> 'colour' AND local_space <> ?`
