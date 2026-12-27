import { readFile, stat } from 'node:fs/promises'
import type { ItemRow, Library } from '../library'
import { mimeByExt, type MediaStore } from '../media'
import { siteFromAddress } from '../page/reader'
import { lockedKeyError, type SettingsStore } from '../settings'
import type { Vectors } from '../vectors'
import { Worker } from '../worker'
import { AiClient, vectorSpace } from './client'
import { describe, textToEmbed } from './describe'
import { relatedWords } from './related'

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
  private readonly queryVectors = new RecentAnswers<Float32Array>()
  private readonly relatedWords = new RecentAnswers<string[]>()
  private openClient: AiClient | null = null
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
    const { settings, fetcher } = this.parts
    const { value: key, error } = settings.key()
    if (error || settings.missingForAi()) return null
    const { aiProvider: provider, aiBaseUrl: baseUrl, aiModel: model, embedModel } = settings.read()
    this.openClient ??= new AiClient(fetcher, { provider, baseUrl, key, model, embedModel }, this.session.signal)
    return this.openClient
  }

  vectorSpace(): string {
    const { aiBaseUrl, embedModel } = this.parts.settings.read()
    return embedModel && vectorSpace(aiBaseUrl, embedModel)
  }

  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'> {
    if (!this.parts.settings.read().aiEnabled || this.parts.settings.missingForAi()) return { ai: 'off', ai_error: '' }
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
    this.openClient = null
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
    const space = this.vectorSpace()
    if (!client || !space || text.length < 2 || !this.parts.vectors.count(space)) return null
    const vector = await this.queryVectors.get(`${space}${text.toLowerCase()}`, waitMs, () => client.embed(text))
    return vector && { space, vector }
  }

  async wordsRelatedTo(text: string, waitMs: number): Promise<string[] | null> {
    const client = this.client()
    if (!client || client.settings.embedModel || text.length < 3) return null
    const { baseUrl, model } = client.settings
    const question = JSON.stringify([baseUrl, model, text.toLowerCase()])
    return this.relatedWords.get(question, waitMs, () => relatedWords(client, text))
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
    const vector = client.settings.embedModel
      ? await client.embed(textToEmbed({ ...before, ...described(before) })).catch(() => null)
      : null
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

class RecentAnswers<T> {
  private readonly answers = new Map<string, Promise<T>>()

  async get(question: string, waitMs: number, ask: () => Promise<T>): Promise<T | null> {
    const known = this.answers.get(question)
    const answer = known ?? ask()
    this.answers.delete(question)
    this.answers.set(question, answer)
    if (!known) answer.catch(() => this.answers.delete(question))
    if (this.answers.size > rememberedQueries) this.answers.delete(this.answers.keys().next().value!)

    let timer: NodeJS.Timeout | undefined
    const tooSlow = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, waitMs, null)
    })
    const inTime = await Promise.race([answer.catch(() => null), tooSlow])
    clearTimeout(timer)
    return inTime
  }
}

function hasOwnName(row: ItemRow): boolean {
  if (row.type === 'music') return true
  const isOnlySiteName = [row.source, siteFromAddress(row.url), URL.parse(row.url)?.hostname].includes(row.title)
  return row.type === 'link' && row.page === 'read' && row.title.length <= maxPageTitle && !isOnlySiteName
}
