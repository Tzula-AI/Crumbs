import type { DatabaseSync } from 'node:sqlite'
import { setImmediate as nextTurn, setTimeout as wait } from 'node:timers/promises'
import type { Chat, ChatDetail, ChatMessage, ChatQuestion, ChatSubject } from '@shared/types'
import type { AiClient, Turn } from '../ai/client'
import type { Enricher } from '../ai/enricher'
import { refusedByService } from '../ai/failure'
import type { Boards } from '../boards'
import type { Library } from '../library'
import type { MediaStore } from '../media'
import { NotShared, type Privacy } from '../privacy'
import type { Retrieval } from '../retrieval/retrieve'
import { signInAgainError, type SettingsStore } from '../settings'
import type { Styles } from '../styles'
import { TemporaryError } from '../worker'
import type { ChangeRecord, Forgotten, LibraryChanges } from './changes'
import { LibraryConversation } from './conversation'
import type { Overview } from './overview'
import { instructions, tools } from './prompt'
import { ChatStore, type MessageRow } from './store'
import { readableText } from './text'

interface ChatsParts {
  db: DatabaseSync
  library: Library
  media: MediaStore
  boards: Boards
  styles: Styles
  retrieval: Retrieval
  privacy: Privacy
  enricher: Enricher
  settings: SettingsStore
  retryMs: number
  changed(change: { chatId: string; message: ChatMessage }): void
  overview: Overview
  libraryChanges: LibraryChanges
}

const maxQuestionLength = 4000
const maxAttached = 12
const maxAnswerTokens = 1500
const maxToolRounds = 8
const maxRestarts = 3
const maxRetryWaitMs = 5000
const minMsBetweenUpdates = 70
const stillWriting = 'An answer is still being written. Wait for it or stop it first.'

export class Chats {
  private readonly store: ChatStore
  private readonly overview: Overview
  private readonly libraryChanges: LibraryChanges
  private readonly running = new Map<string, { stop: AbortController; done: Promise<void> }>()

  constructor(private readonly parts: ChatsParts) {
    this.overview = parts.overview
    this.libraryChanges = parts.libraryChanges
    this.store = new ChatStore(parts.db, parts.library, this.libraryChanges)
  }

  list(): Chat[] {
    return this.store.list()
  }

  detail(id: string): ChatDetail | null {
    const chat = this.store.chat(id)
    return chat && { ...chat, messages: this.store.messages(id).map((row) => this.store.toMessage(id, row)) }
  }

  send({ chatId, text, itemIds = [], about }: ChatQuestion): ChatDetail {
    const question = String(text).trim().slice(0, maxQuestionLength)
    if (!question) throw new Error('Type a question first.')
    if (chatId !== undefined) {
      this.store.requireChat(chatId)
      if (this.running.has(chatId)) throw new Error(stillWriting)
    }
    this.requireShareable(itemIds)
    const id = this.store.addQuestion(chatId, question, [...new Set(itemIds)], about ? this.subject(about) : null)
    return this.startReply(id)
  }

  retry(chatId: string): ChatDetail {
    this.store.requireChat(chatId)
    if (this.running.has(chatId)) throw new Error(stillWriting)
    const last = this.store.messages(chatId).at(-1)
    if (last?.sender !== 'crumbs' || (last.state !== 'failed' && last.state !== 'stopped')) {
      throw new Error('There is no unfinished answer to try again.')
    }
    this.store.changeReply(last.id, { text: '', state: 'searching', error: '', item_ids: [], given_ids: [], is_outdated: 0 })
    return this.startReply(chatId)
  }

  async stop(chatId: string): Promise<void> {
    const reply = this.running.get(chatId)
    reply?.stop.abort()
    await reply?.done
  }

  undo(chatId: string, changeId: string): ChatDetail {
    this.store.requireChat(chatId)
    if (this.running.has(chatId)) throw new Error(stillWriting)
    const message = this.store.messages(chatId).find(({ changes }) => changes.some(({ id }) => id === changeId))
    const change = message?.changes.find(({ id }) => id === changeId)
    if (!message || !change || change.isUndone) throw new Error('This change can not be undone any more.')
    this.libraryChanges.undo(change)
    change.isUndone = true
    this.store.changeReply(message.id, { changes: message.changes })
    return this.detail(chatId)!
  }

  forget(gone: Forgotten): void {
    this.store.forget(gone)
  }

  rename(id: string, title: string): void {
    this.store.rename(id, title)
  }

  async delete(id: string): Promise<void> {
    await this.stop(id)
    this.store.delete(id)
  }

  async close(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)))
  }

  private startReply(chatId: string): ChatDetail {
    const stop = new AbortController()
    const done = this.reply(chatId, stop.signal).finally(() => this.running.delete(chatId))
    this.running.set(chatId, { stop, done })
    return this.detail(chatId)!
  }

  private async reply(chatId: string, stop: AbortSignal): Promise<void> {
    await nextTurn()
    const draft = new Draft(chatId, this.store.messages(chatId).at(-1)!, this.store, (message) => this.parts.changed({ chatId, message }))
    try {
      const client = this.readyClient()
      await this.answerWhileShared(client, chatId, draft, stop)
      draft.finish('done')
    } catch (error) {
      if (stop.aborted) draft.finish('stopped')
      else draft.finish('failed', explained(error))
    }
    this.store.touch(chatId)
  }

  private async answerWhileShared(
    client: AiClient,
    chatId: string,
    draft: Draft,
    stop: AbortSignal
  ): Promise<void> {
    for (let start = 1; ; start++) {
      try {
        await this.answer(client, chatId, draft, stop)
        return
      } catch (error) {
        if (!(error instanceof NotShared) || stop.aborted) throw error
        draft.startAgain()
        draft.readAgain()
        if (start >= maxRestarts) throw new Error('Something this answer used became private or was covered. Try again.')
      }
    }
  }

  private async answer(client: AiClient, chatId: string, draft: Draft, stop: AbortSignal): Promise<void> {
    const { library, media, retrieval, privacy } = this.parts
    const gatheredAt = privacy.now()
    const checkIsCurrent = () => {
      if (gatheredAt !== privacy.now()) throw new NotShared()
    }
    const messages = this.store.messages(chatId)
    const conversation = await LibraryConversation.start(chatId, messages.at(-2)!, messages.slice(0, -2), {
      library, media, retrieval, overview: this.overview, store: this.store, changes: this.libraryChanges,
      doneBefore: messages.at(-1)!.changes, remember: (change) => draft.addChange(change), checkIsCurrent
    })
    draft.itemsIn = (written) => conversation.itemsMentionedIn(written)
    for (let round = 1; ; round++) {
      stop.throwIfAborted()
      draft.remember([...conversation.given])
      const { text, calls } = await this.nextTurn(client, conversation, round <= maxToolRounds, draft, stop, gatheredAt)
      if (!calls.length || round > maxToolRounds) {
        if (!readableText(text, false)) throw new Error('The answer could not be read. Try again.')
        return
      }
      draft.startAgain()
      if (!library.mayAllLeave([...conversation.given])) throw new NotShared()
      await conversation.runTools(text, calls)
    }
  }

  private async nextTurn(client: AiClient, conversation: LibraryConversation, mayCallTools: boolean, draft: Draft, stop: AbortSignal, gatheredAt: number): Promise<Turn> {
    const ask = () =>
      this.parts.privacy.whileShared([...conversation.given], (stopped) =>
        client.converse({
          system: instructions,
          exchanges: conversation.exchanges,
          tools,
          mayCallTools,
          maxAnswerTokens,
          stopped: AbortSignal.any([stopped, stop]),
          onText: (added) => draft.add(added)
        }), gatheredAt
      )
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof TemporaryError) || draft.hasText || stop.aborted) throw error
      await wait(Math.min(error.retryAfterMs || this.parts.retryMs, maxRetryWaitMs), undefined, { signal: stop })
      return ask()
    }
  }

  private readyClient(): AiClient {
    const { settings, enricher, library } = this.parts
    if (!settings.read().aiEnabled) throw new Error('AI is off. Turn it on in Settings to chat.')
    const missing = settings.missingForAi()
    if (missing) throw new Error(`${missing} You can do that in Settings.`)
    const { error } = settings.credential()
    if (error) throw new Error(error)
    if (!library.count()) throw new Error('Save something first, then ask about it.')
    if (!this.overview.total()) throw new Error('Everything you saved is private, so AI can not look at it.')
    return enricher.client()!
  }

  private requireShareable(itemIds: readonly string[]): void {
    const { library } = this.parts
    if (new Set(itemIds).size > maxAttached) throw new Error(`Attach at most ${maxAttached} things to one question.`)
    for (const id of itemIds) {
      const { is_private, is_being_marked, title } = library.visibleRow(id)
      if (is_private) throw new Error(`"${title}" is private, so AI can not look at it. Share it first or remove it from the question.`)
      if (is_being_marked) throw new Error(`"${title}" is still being marked up. Finish that first.`)
      if (!library.mayAllLeave([id])) throw new Error(`"${title}" is still being saved. Try again in a moment.`)
    }
  }

  private subject({ kind, id }: NonNullable<ChatQuestion['about']>): ChatSubject {
    const { boards, styles } = this.parts
    const found = kind === 'board' ? boards.detail(id) : styles.style(id)
    if (!found) throw new Error(`This ${kind} no longer exists.`)
    const shared = kind === 'board' ? this.overview.boards() : this.overview.styles()
    if (found.count && !shared.some((group) => group.id === id)) {
      throw new Error(`Everything in this ${kind} is private, so AI can not look at it.`)
    }
    return { kind, id, name: found.name }
  }
}

class Draft {
  itemsIn: (written: string) => string[] = () => []
  private text = ''
  private lastSentAt = -Infinity
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly chatId: string,
    private reply: MessageRow,
    private readonly store: ChatStore,
    private readonly changed: (message: ChatMessage) => void
  ) {}

  get hasText(): boolean {
    return this.text !== ''
  }

  add(text: string): void {
    this.text += text
    this.timer ??= setTimeout(() => this.send('writing'), Math.max(0, this.lastSentAt + minMsBetweenUpdates - performance.now()))
  }

  remember(givenIds: string[]): void {
    this.store.changeReply(this.reply.id, { given_ids: givenIds })
  }

  addChange(change: ChangeRecord): void {
    this.reply.changes.push(change)
    this.store.changeReply(this.reply.id, { changes: this.reply.changes })
    this.send('searching')
  }

  readAgain(): void {
    this.reply = this.store.changeReply(this.reply.id, { is_outdated: 0 }) ?? this.reply
  }

  startAgain(): void {
    if (!this.text) return
    this.text = ''
    this.send('searching')
  }

  finish(state: 'done' | 'stopped' | 'failed', error = ''): void {
    this.send(state, error)
  }

  private send(state: ChatMessage['state'], error = ''): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = null
    this.lastSentAt = performance.now()
    const settledText = state === 'writing' ? this.text.replace(/item-\d*$/, '') : this.text
    const row = this.store.changeReply(this.reply.id, { text: this.text, state, error, item_ids: this.itemsIn(settledText) })
    if (row) this.changed(this.store.toMessage(this.chatId, row))
  }
}

function explained(error: unknown): string {
  if (error instanceof TemporaryError) return `${error.message} Check your connection and try again.`
  const message = error instanceof Error ? error.message : ''
  if (message === refusedByService) return 'The AI service refused this question. Try again, or choose another model in Settings.'
  if (message === signInAgainError || message === 'The key was not accepted.') return `${message} You can do that in Settings.`
  return message || 'The answer could not be written. Try again.'
}
