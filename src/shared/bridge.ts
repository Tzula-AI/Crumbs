import type { Rect } from './capture'
import type { ComponentDetails, Settings } from './types'

export const HOST_NAME = 'ai.tzula.crumbs'
export const EXTENSION_ID = 'ncgnajpbkkcggjcmgpohpmdggbaaldlg'
export const FIREFOX_ID = 'crumbs@tzula.ai'
export const CHUNK_BYTES = 384 * 1024
export const LARGEST_FILE_BYTES = 500 * 1024 * 1024
export const TOO_LARGE = 'This file is larger than 500 MB, so it was not saved.'
export const NOT_OPEN = 'Crumbs is not open.'

export const AGENT_BACKGROUND = '--agent-background'

export interface AgentCapabilities {
  access: Settings['agentAccess'] | 'closed'
  capture: boolean
}

export interface BridgePlace {
  agent?: AgentCapabilities & { wake: boolean; reason?: string }
  socket: string
  isExtensionOn: boolean
  open: { command: string; args: string[]; env: Record<string, string> }
}

export type Hello = { role: 'extension'; browser: string; canReadPages: boolean } | { role: 'agent'; version?: number }

export interface PageFacts {
  url: string
  title: string
  siteName: string
}

export interface BrowserPage extends PageFacts {
  tabId: number
  bounds: Rect
  isFront: boolean
  canRead: boolean
}

export interface WebPart {
  id: string
  name: string
  kind: 'page' | 'section' | 'card' | 'picture' | 'video' | 'sound' | 'button' | 'text' | 'icon'
  bounds: Rect
}

export interface SentFile {
  file: string
  mime: string
  name: string
}

export type Described =
  | { as: 'component'; component: ComponentDetails; page: PageFacts }
  | { as: 'picture'; picture: SentFile; page: PageFacts }
  | { as: 'text'; text: string; page: PageFacts }
  | { as: 'page'; page: PageFacts }

export type PageSave = { page: PageFacts; title?: string } & (
  | ({ as: 'file' } & SentFile)
  | { as: 'link'; picture?: SentFile }
)

export interface BoardChoice {
  id: string
  name: string
  cover: string
}

export type MediaOutcome = { itemId: string; message: string }

export interface Wire {
  send(message: unknown): void
}

type Message =
  | { id: number; ask: string; with?: unknown }
  | { id: number; ok: true; value?: unknown }
  | { id: number; ok: false; message: string }
  | { tell: string; with?: unknown }

export type Handlers = Record<string, (value: never) => unknown>

export class Line {
  private count = 0
  private readonly waiting = new Map<number, { done(value: unknown): void; fail(error: Error): void }>()
  private isClosed = false

  constructor(private readonly wire: Wire, private readonly handlers: Handlers) {}

  ask<T>(name: string, value?: unknown, deadlineMs = 10_000): Promise<T> {
    if (this.isClosed) return Promise.reject(new Error(NOT_OPEN))
    const id = ++this.count
    return new Promise<T>((done, fail) => {
      const timer = deadlineMs > 0 ? setTimeout(() => this.settle(id)?.fail(new Error('This took too long.')), deadlineMs) : undefined
      this.waiting.set(id, {
        done: (answer) => (clearTimeout(timer), done(answer as T)),
        fail: (error) => (clearTimeout(timer), fail(error))
      })
      this.wire.send({ id, ask: name, with: value })
    })
  }

  tell(name: string, value?: unknown): void {
    if (!this.isClosed) this.wire.send({ tell: name, with: value })
  }

  receive(raw: unknown): void {
    if (typeof raw !== 'object' || raw === null || this.isClosed) return
    const message = raw as Message
    if ('ask' in message) void this.answer(message.id, message.ask, message.with)
    else if ('tell' in message) void this.run(message.tell, message.with).catch(() => {})
    else if (message.ok) this.settle(message.id)?.done(message.value)
    else this.settle(message.id)?.fail(new Error(message.message))
  }

  close(): void {
    this.isClosed = true
    for (const { fail } of this.waiting.values()) fail(new Error(NOT_OPEN))
    this.waiting.clear()
  }

  private settle(id: number) {
    const found = this.waiting.get(id)
    this.waiting.delete(id)
    return found
  }

  private async run(name: string, value: unknown): Promise<unknown> {
    if (!Object.hasOwn(this.handlers, name)) throw new Error('Crumbs and its extension are different versions. Reload the extension.')
    return this.handlers[name](value as never)
  }

  private async answer(id: number, name: string, value: unknown): Promise<void> {
    let reply: Message
    try {
      reply = { id, ok: true, value: await this.run(name, value) }
    } catch (error) {
      reply = { id, ok: false, message: error instanceof Error && error.message ? error.message : 'Something went wrong.' }
    }
    if (!this.isClosed) this.wire.send(reply)
  }
}
