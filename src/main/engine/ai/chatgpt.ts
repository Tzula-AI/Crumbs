import type { ChatGptSession } from '../signin/session'
import { TemporaryError } from '../worker'
import {
  lifetimeOf,
  readBody,
  requireAlive,
  sendToAi,
  unreachable,
  type AiClient,
  type AiSettings,
  type ChatPart,
  type ChatRequest
} from './client'
import { eventsOf } from './events'
import { failureFor, fieldRefused, readError, refusalOf, UnknownModel } from './failure'

const timeoutMs = 90_000

export class ChatGptClient implements AiClient {
  private sendsEffort = true
  private model: string

  constructor(
    private readonly fetcher: typeof fetch,
    readonly settings: AiSettings,
    private readonly session: ChatGptSession,
    private readonly mayChangeModel: boolean,
    readonly lifetime: AbortSignal
  ) {
    this.model = settings.model
  }

  async chat(request: ChatRequest): Promise<string> {
    const { model } = this
    try {
      return await this.respond(request)
    } catch (error) {
      if (!(error instanceof UnknownModel) || !this.mayChangeModel) throw error
      if (this.model === model) this.model = await this.session.chooseModelAgain(this.lifetime)
      if (this.model === model) throw error
      return this.respond(request)
    }
  }

  embed(): Promise<Float32Array> {
    return Promise.reject(new Error('ChatGPT accounts have no embedding models.'))
  }

  private async respond(request: ChatRequest): Promise<string> {
    const lifetime = lifetimeOf(this, request.stopped)
    const token = await this.session.accessToken()
    let response = await this.send(request, token, lifetime)
    if (response.status === 401) {
      void response.body?.cancel().catch(() => undefined)
      response = await this.send(request, await this.session.accessToken(token), lifetime)
    }
    if (response.ok) return this.readAnswer(response, lifetime)

    const refusal = refusalOf(response, await readBody(response, lifetime))
    if (this.sendsEffort && fieldRefused(refusal) === 'reasoning_effort') {
      this.sendsEffort = false
      return this.respond(request)
    }
    throw failureFor(refusal, { ...this.settings, model: this.model })
  }

  private send({ system, content }: ChatRequest, token: string, lifetime: AbortSignal): Promise<Response> {
    const parts: ChatPart[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content
    const body = {
      model: this.model,
      instructions: system,
      input: [{ role: 'user', content: parts.map(toInputPart) }],
      ...(this.sendsEffort && { reasoning: { effort: 'low' } }),
      store: false,
      stream: true
    }
    return sendToAi(this.fetcher, `${this.settings.baseUrl}/responses`, token, body, lifetime, timeoutMs)
  }

  private async readAnswer(response: Response, lifetime: AbortSignal): Promise<string> {
    let text = ''
    try {
      for await (const event of eventsOf(response)) {
        requireAlive(lifetime)
        if (event.type === 'response.output_text.delta') text += String(event.delta ?? '')
        if (event.type === 'response.completed') return text
        if (event.type === 'response.incomplete') throw new Error('The AI answer was cut short. Try again.')
        if (event.type === 'response.failed' || event.type === 'error') {
          const failure = event.type === 'error' ? event : event.response
          throw failureFor(
            { status: 500, retryAfterMs: 0, ...readError(failure) },
            { ...this.settings, model: this.model }
          )
        }
      }
    } catch (error) {
      requireAlive(lifetime)
      throw error instanceof TypeError || (error as Error).name === 'TimeoutError' ? unreachable() : error
    }
    throw new TemporaryError('The AI answer was cut short. Try again.')
  }
}

function toInputPart(part: ChatPart): Record<string, string> {
  return part.type === 'text'
    ? { type: 'input_text', text: part.text }
    : { type: 'input_image', image_url: part.image_url.url }
}
