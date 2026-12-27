import { TemporaryError } from '../worker'

export interface AiSettings {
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
  maxTokens: number
}

const chatTimeoutMs = 90_000
const embedTimeoutMs = 20_000
const maxRetryAfterMs = 60_000

export class AiClient {
  constructor(
    private readonly fetcher: typeof fetch,
    readonly settings: AiSettings,
    readonly lifetime: AbortSignal
  ) {}

  async chat({ system, content, maxTokens }: ChatRequest): Promise<string> {
    const reply = await this.post(
      '/chat/completions',
      {
        model: this.settings.model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content }
        ]
      },
      chatTimeoutMs
    )
    const text = (reply as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
    return typeof text === 'string' ? text : ''
  }

  async embed(text: string): Promise<Float32Array> {
    const reply = await this.post(
      '/embeddings',
      { model: this.settings.embedModel, input: text },
      embedTimeoutMs
    )
    const numbers = (reply as { data?: { embedding?: unknown }[] } | null)?.data?.[0]?.embedding
    const vector = Array.isArray(numbers) ? unitVector(numbers) : null
    if (!vector) throw new Error('The AI service sent an answer that could not be read.')
    return vector
  }

  private async post(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    this.requireAlive()
    let response: Response
    let text: string
    try {
      response = await this.fetcher(this.settings.baseUrl + path, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.settings.key}`,
          'content-type': 'application/json',
          'user-agent': 'crumbs/0.1'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.any([this.lifetime, AbortSignal.timeout(timeoutMs)])
      })
      text = await response.text()
    } catch {
      this.requireAlive()
      throw new TemporaryError('The AI service could not be reached.')
    }
    this.requireAlive()
    if (!response.ok) throw failureFor(response)
    try {
      return JSON.parse(text)
    } catch {
      throw new TemporaryError('The AI service sent an answer that could not be read.')
    }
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

function failureFor(response: Response): Error {
  const { status } = response
  if (status === 429 || status === 408) {
    const seconds = Number(response.headers.get('retry-after'))
    const retryAfterMs = seconds > 0 ? Math.min(seconds * 1000, maxRetryAfterMs) : 0
    return new TemporaryError('The AI service is busy. Try again later.', retryAfterMs)
  }
  if (status >= 500) return new TemporaryError('The AI service is not working right now.')
  if (status === 401 || status === 403) return new Error('The key was not accepted.')
  if (status === 402) return new Error('The AI account has run out of credit.')
  if (status === 404) return new Error('The AI model or address was not found.')
  return new Error('The AI service could not read this item.')
}
