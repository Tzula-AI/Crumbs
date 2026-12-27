import type { Settings } from '@shared/types'
import { TemporaryError } from '../worker'
import { failureFor, fieldRefused } from './failure'

export interface AiSettings {
  provider: Settings['aiProvider']
  baseUrl: string
  key: string
  model: string
  embedModel: string
}

export function vectorSpace(baseUrl: string, embedModel: string): string {
  return JSON.stringify([baseUrl, embedModel])
}

export type ChatPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export interface ChatRequest {
  system: string
  content: string | ChatPart[]
  maxAnswerTokens: number
}

const chatTimeoutMs = 90_000
const embedTimeoutMs = 20_000
const maxThinkingTokens = 4000

export class AiClient {
  private limitField: 'max_tokens' | 'max_completion_tokens'
  private sendsEffort: boolean

  constructor(
    private readonly fetcher: typeof fetch,
    readonly settings: AiSettings,
    readonly lifetime: AbortSignal
  ) {
    const isOpenAi = settings.provider === 'openai'
    this.limitField = isOpenAi ? 'max_completion_tokens' : 'max_tokens'
    this.sendsEffort = isOpenAi
  }

  async chat({ system, content, maxAnswerTokens }: ChatRequest): Promise<string> {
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
      chatTimeoutMs
    )
    const text = (reply as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
    return typeof text === 'string' ? text : ''
  }

  async embed(text: string): Promise<Float32Array> {
    const reply = await this.post(
      '/embeddings',
      () => ({ model: this.settings.embedModel, input: text }),
      embedTimeoutMs
    )
    const numbers = (reply as { data?: { embedding?: unknown }[] } | null)?.data?.[0]?.embedding
    const vector = Array.isArray(numbers) ? unitVector(numbers) : null
    if (!vector) throw new Error('The AI service sent an answer that could not be read.')
    return vector
  }

  private async post(
    path: string,
    bodyFor: () => { model: string; [field: string]: unknown },
    timeoutMs: number
  ): Promise<unknown> {
    this.requireAlive()
    const { key, baseUrl } = this.settings
    const body = bodyFor()
    let response: Response
    let text: string
    try {
      response = await this.fetcher(baseUrl + path, {
        method: 'POST',
        headers: {
          ...(key && { authorization: `Bearer ${key}` }),
          'content-type': 'application/json',
          'user-agent': 'crumbs/0.1'
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.any([this.lifetime, AbortSignal.timeout(timeoutMs)])
      })
      text = await response.text()
    } catch {
      this.requireAlive()
      throw new TemporaryError('The AI service could not be reached.')
    }
    this.requireAlive()
    if (!response.ok) {
      if (this.adaptTo(fieldRefused(response, text), body)) return this.post(path, bodyFor, timeoutMs)
      throw failureFor(response, text, body.model)
    }
    try {
      return JSON.parse(text)
    } catch {
      throw new TemporaryError('The AI service sent an answer that could not be read.')
    }
  }

  private adaptTo(refused: string, body: Record<string, unknown>): boolean {
    if (body[refused] === undefined) return false
    if (refused === 'max_tokens') this.limitField = 'max_completion_tokens'
    else this.sendsEffort = false
    return true
  }

  private requireAlive(): void {
    if (this.lifetime.aborted) throw new Error('The AI settings changed. Try again.')
  }
}

function unitVector(numbers: unknown[]): Float32Array | null {
  const vector = Float32Array.from(numbers, Number)
  const length = Math.hypot(...vector)
  if (!Number.isFinite(length) || length === 0) return null
  return vector.map((value) => value / length)
}
