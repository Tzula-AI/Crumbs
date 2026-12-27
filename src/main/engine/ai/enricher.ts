import { readFile, stat } from 'node:fs/promises'
import type { ItemRow, Library } from '../library'
import { mimeByExt, type MediaStore } from '../media'
import { siteFromAddress } from '../page/reader'
import { lockedKeyError, type SettingsStore } from '../settings'
import type { Vectors } from '../vectors'
import { Worker } from '../worker'
import { AiClient, vectorSpace } from './client'
import { describe, textToEmbed } from './describe'

interface EnricherParts {
  library: Library
  media: MediaStore
  vectors: Vectors
  settings: SettingsStore
  fetcher: typeof fetch
  backoffMs: readonly number[]
  changed(): void
}

export interface QueryVector {
  space: string
  vector: Float32Array
}

const concurrency = 2
const maxSentPictureBytes = 3_700_000
const maxSentPictureSide = 7900
const rememberedQueries = 300
const maxPageTitle = 90

export class Enricher {
  private readonly worker: Worker
  private readonly notEmbeddable = new Set<number>()
  private readonly queryVectors = new Map<string, Promise<Float32Array>>()
  private session = new AbortController()

  constructor(private readonly parts: EnricherParts) {
    this.worker = new Worker({
      concurrency,
      backoffMs: parts.backoffMs,
      nextSeq: (busy) =>
        this.client() ? parts.library.nextForAi([...busy, ...this.notEmbeddable], this.vectorSpace()) : null,
      run: (seq) => this.enrich(seq),
      giveUp: (seq, error) => this.giveUp(seq, error)
    })
  }

  client(): AiClient | null {
    return this.parts.settings.read().aiEnabled ? this.clientEvenIfOff() : null
  }

  clientEvenIfOff(): AiClient | null {
    const { aiBaseUrl: baseUrl, aiModel: model, embedModel } = this.parts.settings.read()
    const { value: key } = this.parts.settings.key()
    return key ? new AiClient(this.parts.fetcher, { baseUrl, key, model, embedModel }, this.session.signal) : null
  }

  vectorSpace(): string {
    const { aiBaseUrl, embedModel } = this.parts.settings.read()
    return vectorSpace(aiBaseUrl, embedModel)
  }

  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'> {
    const { aiEnabled, hasKey } = this.parts.settings.read()
    if (!aiEnabled || !hasKey) return { ai: 'off', ai_error: '' }
    const { error } = this.parts.settings.key()
    return { ai: error ? 'failed' : 'pending', ai_error: error }
  }

  openLockedKeyAgain(): void {
    const { settings, changed } = this.parts
    if (!settings.key().error) return
    settings.openKeyAgain()
    if (settings.key().error) return
    this.startOver()
    changed()
  }

  wake(): void {
    this.worker.wake()
  }

  startOver(): void {
    this.session.abort()
    this.session = new AbortController()
    this.worker.interrupt()
    this.notEmbeddable.clear()
    this.parts.library.setUnreadAi(this.startingAiState(), lockedKeyError)
    this.worker.wake()
  }

  async stop(): Promise<void> {
    this.session.abort()
    await this.worker.stop()
  }

  async queryVector(text: string, waitMs: number): Promise<QueryVector | null> {
    const client = this.client()
    if (!client || text.length < 2) return null
    const space = this.vectorSpace()
    if (!this.parts.vectors.count(space)) return null

    const remembered = `${space}${text.toLowerCase()}`
    const known = this.queryVectors.get(remembered)
    const asked = known ?? client.embed(text)
    this.queryVectors.delete(remembered)
    this.queryVectors.set(remembered, asked)
    if (!known) asked.catch(() => this.queryVectors.delete(remembered))
    if (this.queryVectors.size > rememberedQueries) this.queryVectors.delete(this.queryVectors.keys().next().value!)

    let timer: NodeJS.Timeout | undefined
    const tooSlow = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, waitMs, null)
    })
    const vector = await Promise.race([asked.catch(() => null), tooSlow])
    clearTimeout(timer)
    return vector && { space, vector }
  }

  private async enrich(seq: number): Promise<void> {
    const client = this.client()
    const row = this.parts.library.rowBySeq(seq)
    if (!client || !row) return
    if (row.ai === 'pending') await this.describeAndEmbed(client, row)
    else await this.embed(client, row)
  }

  private async describeAndEmbed(client: AiClient, asked: ItemRow): Promise<void> {
    const { library, vectors, changed } = this.parts
    const { seq } = asked
    const description = await describe(client, asked, await this.pictureDataUrl(asked))
    const described = (row: ItemRow): Partial<ItemRow> => ({
      title: row.title_edited || hasOwnName(row) ? row.title : description.title,
      tags: row.tags_edited ? row.tags : JSON.stringify(description.tags),
      readable_text: row.type === 'image' ? description.readableText : row.readable_text,
      summary: description.summary,
      ai: 'ready',
      ai_error: '',
      text_version: row.text_version + 1
    })

    const before = library.rowBySeq(seq)
    if (!before) return
    const vector = await client.embed(textToEmbed({ ...before, ...described(before) })).catch(() => null)
    client.lifetime.throwIfAborted()
    const latest = library.rowBySeq(seq)
    if (latest?.ai !== 'pending') return
    const changes = described(latest)
    library.change(seq, changes)
    if (vector && latest.text_version === before.text_version) {
      vectors.save(seq, this.vectorSpace(), changes.text_version!, vector)
    }
    changed()
  }

  private async embed(client: AiClient, row: ItemRow): Promise<void> {
    const vector = await client.embed(textToEmbed(row))
    if (!this.parts.library.rowBySeq(row.seq)) return
    this.parts.vectors.save(row.seq, this.vectorSpace(), row.text_version, vector)
  }

  private async pictureDataUrl(row: ItemRow): Promise<string> {
    if (!row.media_ext) return ''
    const original = this.parts.media.path('item', row.id, row.media_ext)
    try {
      const sendOriginal =
        (await stat(original)).size <= maxSentPictureBytes && Math.max(row.width, row.height) <= maxSentPictureSide
      const path = sendOriginal ? original : this.parts.media.path('thumb', row.id, row.media_ext)
      const mime = sendOriginal ? mimeByExt[row.media_ext] : mimeByExt.jpg
      return `data:${mime};base64,${(await readFile(path)).toString('base64')}`
    } catch {
      throw new Error('The saved picture could not be opened.')
    }
  }

  private giveUp(seq: number, error: unknown): void {
    if (this.parts.library.rowBySeq(seq)?.ai !== 'pending') {
      this.notEmbeddable.add(seq)
      return
    }
    const message = error instanceof Error ? error.message : 'The AI service could not read this item.'
    this.parts.library.change(seq, { ai: 'failed', ai_error: message })
    this.parts.changed()
  }
}

function hasOwnName(row: ItemRow): boolean {
  if (row.type === 'music') return true
  const isOnlySiteName = [row.source, siteFromAddress(row.url), URL.parse(row.url)?.hostname].includes(row.title)
  return row.type === 'link' && row.page === 'read' && row.title.length <= maxPageTitle && !isOnlySiteName
}
