import { readFile, stat } from 'node:fs/promises'
import { RecentAnswers } from '../answers'
import type { ItemRow, Library } from '../library'
import { mimeByExt, type MediaStore } from '../media'
import { NotShared, type Privacy } from '../privacy'
import { siteFromAddress } from '../page/reader'
import { usageLimitError, recoverableErrors, type SettingsStore } from '../settings'
import type { ChatGptSession } from '../signin/session'
import type { Vectors } from '../vectors'
import { Worker } from '../worker'
import { ChatGptClient } from './chatgpt'
import { KeyClient, vectorSpace, type AiClient, type AiSettings } from './client'
import { describe, textToEmbed } from './describe'
import { UsageLimitReached } from './failure'
import { relatedWords } from './related'

interface EnricherParts {
  library: Library
  media: MediaStore
  vectors: Vectors
  privacy: Privacy
  settings: SettingsStore
  fetcher: typeof fetch
  chatGptSession: ChatGptSession
  limitRetryMs: number
  backoffMs: readonly number[]
  changed(): void
  waitsForSound(): number[]
}

export interface QueryVector {
  space: string
  vector: Float32Array
}

const concurrency = 2
const maxSentPictureBytes = 3_700_000
const maxSentPictureSide = 7900
const maxPageTitle = 90
const readFromPicture = new Set<ItemRow['type']>(['image', 'component', 'video', 'file'])
const namedByThePerson = new Set<ItemRow['type']>(['music', 'file', 'colour'])

export class Enricher {
  private readonly worker: Worker
  private readonly notEmbeddable = new Set<number>()
  private readonly queryVectors = new RecentAnswers<Float32Array>()
  private readonly relatedWords = new RecentAnswers<string[]>()
  private openClient: AiClient | null = null
  private session = new AbortController()
  private limitPause: NodeJS.Timeout | null = null

  constructor(private readonly parts: EnricherParts) {
    this.worker = new Worker({
      concurrency,
      backoffMs: parts.backoffMs,
      nextSeq: (busy) =>
        this.client() ? parts.library.nextForAi([...busy, ...this.notEmbeddable, ...parts.waitsForSound()], this.vectorSpace()) : null,
      run: (seq) => this.enrich(seq),
      giveUp: (seq, error) => this.giveUp(seq, error)
    })
  }

  client(): AiClient | null {
    return this.parts.settings.read().aiEnabled ? this.clientEvenIfOff() : null
  }

  clientEvenIfOff(): AiClient | null {
    const { settings } = this.parts
    const { key, chatGpt, error } = settings.credential()
    if (error || settings.missingForAi()) return null
    this.openClient ??= this.newClient(key, chatGpt)
    return this.openClient
  }

  vectorSpace(): string {
    const { aiBaseUrl, embedModel } = this.parts.settings.read()
    return embedModel && vectorSpace(aiBaseUrl, embedModel)
  }

  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'> {
    if (!this.parts.settings.read().aiEnabled || this.parts.settings.missingForAi()) return { ai: 'off', ai_error: '' }
    const error = this.parts.settings.credential().error || (this.limitPause ? usageLimitError : '')
    return { ai: error ? 'failed' : 'pending', ai_error: error }
  }

  tryAgain(): void {
    const { settings, changed } = this.parts
    if (!this.limitPause) {
      if (!settings.credential().error) return
      settings.openSecretsAgain()
      if (settings.credential().error) return
    }
    this.startOver()
    changed()
  }

  showWhatBlocksAi(): void {
    this.parts.library.setUnreadAi(this.startingAiState(), recoverableErrors)
    this.parts.changed()
  }

  wake(): void {
    this.worker.wake()
  }

  heard(seq: number, hasNews: boolean): void {
    const row = this.parts.library.rowBySeq(seq)
    const isWorthAsking = hasNews && row?.ai === 'ready' && !row.is_private && (row.type === 'sound' || row.spoken_text !== '')
    const asking = this.startingAiState()
    if (isWorthAsking && asking.ai === 'pending') this.parts.library.change(seq, asking)
    this.wake()
  }

  startOver(): void {
    this.session.abort()
    this.session = new AbortController()
    this.openClient = null
    clearTimeout(this.limitPause ?? undefined)
    this.limitPause = null
    this.worker.interrupt()
    this.notEmbeddable.clear()
    this.parts.library.setUnreadAi(this.startingAiState(), recoverableErrors)
    this.worker.wake()
  }

  async stop(): Promise<void> {
    this.session.abort()
    clearTimeout(this.limitPause ?? undefined)
    await this.worker.stop()
  }

  async queryVector(text: string, waitMs: number): Promise<QueryVector | null> {
    const client = this.clientForVectors(text)
    if (!client) return null
    const space = this.vectorSpace()
    const vector = await this.queryVectors.get(`${space}${text.toLowerCase()}`, waitMs, () => client.embed(text))
    return vector && { space, vector }
  }

  knownQueryVector(text: string): QueryVector | null | undefined {
    if (!this.clientForVectors(text)) return null
    const space = this.vectorSpace()
    const vector = this.queryVectors.known(`${space}${text.toLowerCase()}`)
    return vector && { space, vector }
  }

  async wordsRelatedTo(text: string, waitMs: number): Promise<string[] | null> {
    const client = this.clientForRelatedWords(text)
    return client && this.relatedWords.get(relatedQuestion(client, text), waitMs, () => relatedWords(client, text))
  }

  knownWordsRelatedTo(text: string): string[] | null | undefined {
    const client = this.clientForRelatedWords(text)
    return client && this.relatedWords.known(relatedQuestion(client, text))
  }

  private clientForVectors(text: string): AiClient | null {
    const space = this.vectorSpace()
    return space && text.length >= 2 && this.parts.vectors.hasAny(space) ? this.client() : null
  }

  private clientForRelatedWords(text: string): AiClient | null {
    const client = text.length >= 3 && !this.limitPause ? this.client() : null
    return client?.settings.embedModel ? null : client
  }

  private newClient(key: string, chatGpt: boolean): AiClient {
    const { settings, fetcher, chatGptSession } = this.parts
    const { aiProvider: provider, aiAccess: access, aiBaseUrl: baseUrl, aiModel: model, embedModel } = settings.read()
    const chosen: AiSettings = { provider, access, baseUrl, model, embedModel }
    const { signal } = this.session
    if (!chatGpt) return new KeyClient(fetcher, chosen, key, signal)
    const mayChangeModel = model === settings.chatGptAccount()?.model
    return new ChatGptClient(fetcher, chosen, chatGptSession, mayChangeModel, signal)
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
    const { privacy } = this.parts
    const hiddenBefore = library.timesHiddenIn(asked.id)
    const description = await privacy.whileShared([asked.id], async (stopped) =>
      describe(client, asked, await this.pictureDataUrl(asked), stopped)
    )
    const described = (row: ItemRow): Partial<ItemRow> => ({
      title: row.title_edited || hasOwnName(row) ? row.title : description.title,
      tags: row.tags_edited ? row.tags : JSON.stringify([...new Set([...(JSON.parse(row.own_tags) as string[]), ...description.tags])]),
      readable_text: readFromPicture.has(row.type) ? description.readableText : row.readable_text,
      summary: description.summary,
      ai: 'ready',
      ai_error: '',
      text_version: row.text_version + 1
    })

    const before = library.rowBySeq(seq)
    if (!before || library.timesHiddenIn(asked.id) !== hiddenBefore) return
    const vector = client.settings.embedModel
      ? await privacy
          .whileShared([asked.id], (stopped) => client.embed(textToEmbed({ ...before, ...described(before) }), stopped))
          .catch(() => null)
      : null
    client.lifetime.throwIfAborted()
    const latest = library.rowBySeq(seq)
    if (latest?.ai !== 'pending' || library.timesHiddenIn(asked.id) !== hiddenBefore) return
    const changes = described(latest)
    library.change(seq, changes)
    if (vector && latest.text_version === before.text_version) {
      vectors.save(seq, this.vectorSpace(), changes.text_version!, vector)
    }
    changed()
  }

  private async embed(client: AiClient, row: ItemRow): Promise<void> {
    const { library, privacy, vectors } = this.parts
    const hiddenBefore = library.timesHiddenIn(row.id)
    const vector = await privacy.whileShared([row.id], (stopped) => client.embed(textToEmbed(row), stopped))
    if (!library.mayAllLeave([row.id]) || library.timesHiddenIn(row.id) !== hiddenBefore) return
    vectors.save(row.seq, this.vectorSpace(), row.text_version, vector)
  }

  private async pictureDataUrl(row: ItemRow): Promise<string> {
    const picture = this.parts.library.pictureOf(row, 0)
    if (!picture) return ''
    const original = { path: this.parts.media.picturePath(row.id, picture), mime: mimeByExt[picture.ext] }
    try {
      const sendOriginal =
        (await stat(original.path)).size <= maxSentPictureBytes && Math.max(row.width, row.height) <= maxSentPictureSide
      const { path, mime } = sendOriginal ? original : this.parts.media.thumbFile(row.id, picture)
      return `data:${mime};base64,${(await readFile(path)).toString('base64')}`
    } catch {
      throw new Error('The saved picture could not be opened.')
    }
  }

  private pauseUntilLimitResets(): void {
    clearTimeout(this.limitPause ?? undefined)
    this.limitPause = setTimeout(() => {
      this.startOver()
      this.parts.changed()
    }, this.parts.limitRetryMs)
    this.limitPause.unref()
    this.showWhatBlocksAi()
  }

  private giveUp(seq: number, error: unknown): void {
    if (error instanceof NotShared) return
    if (error instanceof UsageLimitReached) {
      this.pauseUntilLimitResets()
      return
    }
    if (this.parts.library.rowBySeq(seq)?.ai !== 'pending') {
      this.notEmbeddable.add(seq)
      return
    }
    const message = error instanceof Error ? error.message : 'The AI service could not read this item.'
    this.parts.library.change(seq, { ai: 'failed', ai_error: message })
    this.parts.changed()
  }
}

function relatedQuestion({ settings: { baseUrl, model } }: AiClient, text: string): string {
  return JSON.stringify([baseUrl, model, text.toLowerCase()])
}

function hasOwnName(row: ItemRow): boolean {
  if (namedByThePerson.has(row.type)) return true
  const isOnlySiteName = [row.source, siteFromAddress(row.url), URL.parse(row.url)?.hostname].includes(row.title)
  return row.type === 'link' && row.page === 'read' && row.title.length <= maxPageTitle && !isOnlySiteName
}
