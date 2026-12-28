import type { Settings } from '@shared/types'
import { TemporaryError } from '../worker'
import { failureFor, fieldRefused, refusalOf } from './failure'
import { lifetimeOf, readBody, sendToAi } from './request'
import { readStreamedTurn, turnOf } from './stream'

export interface AiSettings {
  provider: Settings['aiProvider']
  access: Settings['aiAccess']
  baseUrl: string
  model: string
  embedModel: string
}

export interface AiClient {
  readonly settings: AiSettings
  readonly lifetime: AbortSignal
  chat(request: ChatRequest): Promise<string>
  converse(request: Conversation): Promise<Turn>
  embed(text: string, stopped?: AbortSignal): Promise<Float32Array>
}

export function vectorSpace(baseUrl: string, embedModel: string): string {
  return JSON.stringify([baseUrl, embedModel])
}

export type ChatPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export interface ChatRequest {
  system: string
  content: string | ChatPart[]
  maxAnswerTokens: number
  stopped?: AbortSignal
}

export interface ToolCall {
  id: string
  name: string
  input: string
}

export interface Tool {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type Exchange =
  | { from: 'person'; content: ChatPart[] }
  | { from: 'model'; text: string; calls: ToolCall[] }
  | { from: 'tool'; callId: string; text: string }

export interface Conversation {
  system: string
  exchanges: readonly Exchange[]
  tools: readonly Tool[]
  mayCallTools: boolean
  maxAnswerTokens: number
  stopped: AbortSignal
  onText(added: string): void
}

export interface Turn {
  text: string
  calls: ToolCall[]
}

export const converseTimeoutMs = 180_000
const chatTimeoutMs = 90_000
const embedTimeoutMs = 20_000
const maxThinkingTokens = 4000

type RequestBody = { model: string; [field: string]: unknown }

export class KeyClient implements AiClient {
  private limitField: 'max_tokens' | 'max_completion_tokens'
  private sendsEffort: boolean
  private sendsTools = true
  private streams = true

  constructor(
    private readonly fetcher: typeof fetch,
    readonly settings: AiSettings,
    private readonly key: string,
    readonly lifetime: AbortSignal
  ) {
    const isOpenAi = settings.provider === 'openai'
    this.limitField = isOpenAi ? 'max_completion_tokens' : 'max_tokens'
    this.sendsEffort = isOpenAi
  }

  async chat({ system, content, maxAnswerTokens, stopped }: ChatRequest): Promise<string> {
    const reply = await this.post(
      '/chat/completions',
      () => ({
        model: this.settings.model,
        [this.limitField]: maxAnswerTokens + maxThinkingTokens,
        reasoning_effort: this.sendsEffort ? 'low' : undefined,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content }
        ]
      }),
      chatTimeoutMs,
      stopped
    )
    const text = (reply as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
    return typeof text === 'string' ? text : ''
  }

  async converse({ system, exchanges, tools, mayCallTools, maxAnswerTokens, stopped, onText }: Conversation): Promise<Turn> {
    const lifetime = lifetimeOf(this, stopped)
    const response = await this.send(
      '/chat/completions',
      () => {
        const usesTools = this.sendsTools && tools.length > 0
        return {
          model: this.settings.model,
          [this.limitField]: maxAnswerTokens + maxThinkingTokens,
          reasoning_effort: this.sendsEffort ? 'low' : undefined,
          stream: this.streams || undefined,
          tools: usesTools ? tools.map((tool) => ({ type: 'function', function: tool })) : undefined,
          tool_choice: usesTools && !mayCallTools ? 'none' : undefined,
          messages: [{ role: 'system', content: system }, ...exchanges.map(toChatMessage)]
        }
      },
      converseTimeoutMs,
      stopped
    )
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      return readStreamedTurn(response, lifetime, this.settings, onText)
    }
    const turn = turnOf(parseReply(await readBody(response, lifetime)))
    if (turn.text) onText(turn.text)
    return turn
  }

  async embed(text: string, stopped?: AbortSignal): Promise<Float32Array> {
    const reply = await this.post(
      '/embeddings',
      () => ({ model: this.settings.embedModel, input: text }),
      embedTimeoutMs,
      stopped
    )
    const numbers = (reply as { data?: { embedding?: unknown }[] } | null)?.data?.[0]?.embedding
    const vector = Array.isArray(numbers) ? unitVector(numbers) : null
    if (!vector) throw new Error('The AI service sent an answer that could not be read.')
    return vector
  }

  private async post(path: string, bodyFor: () => RequestBody, timeoutMs: number, stopped?: AbortSignal): Promise<unknown> {
    const response = await this.send(path, bodyFor, timeoutMs, stopped)
    return parseReply(await readBody(response, lifetimeOf(this, stopped)))
  }

  private async send(path: string, bodyFor: () => RequestBody, timeoutMs: number, stopped?: AbortSignal): Promise<Response> {
    const body = bodyFor()
    const lifetime = lifetimeOf(this, stopped)
    const response = await sendToAi(this.fetcher, this.settings.baseUrl + path, this.key, body, lifetime, timeoutMs)
    if (response.ok) return response
    const refusal = refusalOf(response, await readBody(response, lifetime))
    if (this.adaptTo(fieldRefused(refusal), body)) return this.send(path, bodyFor, timeoutMs, stopped)
    throw failureFor(refusal, { ...this.settings, model: body.model })
  }

  private adaptTo(refused: string, body: Record<string, unknown>): boolean {
    if (body[refused] === undefined) return false
    if (refused === 'max_tokens') this.limitField = 'max_completion_tokens'
    else if (refused === 'tools') this.sendsTools = false
    else if (refused === 'stream') this.streams = false
    else this.sendsEffort = false
    return true
  }
}

function toChatMessage(exchange: Exchange): Record<string, unknown> {
  switch (exchange.from) {
    case 'person':
      return { role: 'user', content: exchange.content.length === 1 && exchange.content[0].type === 'text' ? exchange.content[0].text : exchange.content }
    case 'model':
      return {
        role: 'assistant',
        content: exchange.text || (exchange.calls.length ? null : ''),
        ...(exchange.calls.length && {
          tool_calls: exchange.calls.map(({ id, name, input }) => ({ id, type: 'function', function: { name, arguments: input } }))
        })
      }
    case 'tool':
      return { role: 'tool', tool_call_id: exchange.callId, content: exchange.text }
  }
}

function parseReply(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new TemporaryError('The AI service sent an answer that could not be read.')
  }
}

function unitVector(numbers: unknown[]): Float32Array | null {
  const vector = Float32Array.from(numbers, Number)
  const length = Math.hypot(...vector)
  if (!Number.isFinite(length) || length === 0) return null
  return vector.map((value) => value / length)
}
