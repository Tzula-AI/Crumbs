import type { Settings } from '@shared/types'
import { TemporaryError } from '../worker'
import { failureFor, fieldRefused, refusalOf } from './failure'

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

const chatTimeoutMs = 90_000
const embedTimeoutMs = 20_000
const maxThinkingTokens = 4000

export class KeyClient implements AiClient {
  private limitField: 'max_tokens' | 'max_completion_tokens'
  private sendsEffort: boolean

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

  private async post(
    path: string,
    bodyFor: () => { model: string; [field: string]: unknown },
    timeoutMs: number,
    stopped?: AbortSignal
  ): Promise<unknown> {
    const body = bodyFor()
    const lifetime = lifetimeOf(this, stopped)
    const response = await sendToAi(this.fetcher, this.settings.baseUrl + path, this.key, body, lifetime, timeoutMs)
    const text = await readBody(response, lifetime)
    if (!response.ok) {
      const refusal = refusalOf(response, text)
      if (this.adaptTo(fieldRefused(refusal), body)) return this.post(path, bodyFor, timeoutMs, stopped)
      throw failureFor(refusal, { ...this.settings, model: body.model })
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
}

export function lifetimeOf(client: Pick<AiClient, 'lifetime'>, stopped: AbortSignal | undefined): AbortSignal {
  return stopped ? AbortSignal.any([client.lifetime, stopped]) : client.lifetime
}

export async function sendToAi(
  fetcher: typeof fetch,
  url: string,
  key: string,
  body: unknown,
  lifetime: AbortSignal,
  timeoutMs: number
): Promise<Response> {
  requireAlive(lifetime)
  try {
    return await fetcher(url, {
      method: 'POST',
      headers: {
        ...(key && { authorization: `Bearer ${key}` }),
        'content-type': 'application/json',
        'user-agent': 'crumbs/0.1'
      },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.any([lifetime, AbortSignal.timeout(timeoutMs)])
    })
  } catch {
    requireAlive(lifetime)
    throw unreachable()
  }
}

export async function readBody(response: Response, lifetime: AbortSignal): Promise<string> {
  const text = await response.text().catch(() => null)
  requireAlive(lifetime)
  if (text === null) throw unreachable()
  return text
}

export function requireAlive(lifetime: AbortSignal): void {
  if (lifetime.aborted) throw new Error('The AI settings changed. Try again.')
}

export function unreachable(): TemporaryError {
  return new TemporaryError('The AI service could not be reached.')
}

function unitVector(numbers: unknown[]): Float32Array | null {
  const vector = Float32Array.from(numbers, Number)
  const length = Math.hypot(...vector)
  if (!Number.isFinite(length) || length === 0) return null
  return vector.map((value) => value / length)
}
