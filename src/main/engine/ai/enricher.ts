import { readFile, stat } from 'node:fs/promises'
import type { ItemRow, Library } from '../library'
import { mimeByExt, type MediaStore } from '../media'
import { siteFromAddress } from '../page/reader'
import type { SettingsStore } from '../settings'
import type { Vectors } from '../vectors'
import { Worker } from '../worker'
import { AiClient } from './client'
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
  model: string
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
  private readonly closing = new AbortController()

  constructor(private readonly parts: EnricherParts) {
    this.worker = new Worker({
      concurrency,
      backoffMs: parts.backoffMs,
      nextSeq: (busy) =>
        this.client() ? parts.library.nextForAi([...busy, ...this.notEmbeddable], this.embedModel()) : null,
      run: (seq, signal) => this.enrich(seq, signal),
      giveUp: (seq, error) => this.giveUp(seq, error)
    })
  }

  client(): AiClient | null {
    const { aiEnabled, aiBaseUrl, aiModel, embedModel, hasKey } = this.parts.settings.read()
    if (!aiEnabled || !hasKey) return null
    return new AiClient(this.parts.fetcher, {
      baseUrl: aiBaseUrl,
      key: this.parts.settings.key(),
      model: aiModel,
      embedModel
    })
  }

  embedModel(): string {
    return this.parts.settings.read().embedModel
  }

  wake(): void {
    this.worker.wake()
  }

  startOver(): void {
    this.notEmbeddable.clear()
    this.parts.library.setAiAvailable(this.client() !== null)
    this.worker.retryNow()
  }

  async stop(): Promise<void> {
    this.closing.abort()
    await this.worker.stop()
  }

  async queryVector(text: string, waitMs: number): Promise<QueryVector | null> {
    const client = this.client()
    if (!client || text.length < 2) return null
    const { baseUrl, embedModel: model } = client.settings
    if (!this.parts.vectors.count(model)) return null

    const remembered = JSON.stringify([baseUrl, model, text.toLowerCase()])
    const known = this.queryVectors.get(remembered)
    const asked = known ?? client.embed(text, this.closing.signal)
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
    return vector && { model, vector }
  }

  private async enrich(seq: number, signal: AbortSignal): Promise<void> {
    const client = this.client()
    const row = this.parts.library.rowBySeq(seq)
    if (!client || !row) return
    if (row.ai === 'pending') await this.describeAndEmbed(client, row, signal)
    else await this.embed(client, row, signal)
  }

  private async describeAndEmbed(client: AiClient, asked: ItemRow, signal: AbortSignal): Promise<void> {
    const { library, vectors, changed } = this.parts
    const { seq } = asked
    const description = await describe(client, asked, await this.pictureDataUrl(asked), signal)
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
    const vector = await client.embed(textToEmbed({ ...before, ...described(before) }), signal).catch(() => null)
    const latest = library.rowBySeq(seq)
    if (latest?.ai !== 'pending') return
    const changes = described(latest)
    library.change(seq, changes)
    if (vector && latest.text_version === before.text_version) {
      vectors.save(seq, client.settings.embedModel, changes.text_version!, vector)
    }
    changed()
  }

  private async embed(client: AiClient, row: ItemRow, signal: AbortSignal): Promise<void> {
    const vector = await client.embed(textToEmbed(row), signal)
    if (!this.parts.library.rowBySeq(row.seq)) return
    this.parts.vectors.save(row.seq, client.settings.embedModel, row.text_version, vector)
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
