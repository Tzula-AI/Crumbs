import type { ChatGptSession } from '../signin/session'
import { TemporaryError } from '../worker'
import { converseTimeoutMs, type AiClient, type AiSettings, type ChatPart, type ChatRequest, type Conversation, type Exchange, type ToolCall, type Turn } from './client'
import { eventsOf } from './events'
import { failureFor, fieldRefused, readError, refusalOf, UnknownModel } from './failure'
import { lifetimeOf, readBody, requireAlive, sendToAi } from './request'
import { cutShort, streamFailure } from './stream'

const timeoutMs = 90_000
const toolGroup = 'crumbs'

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

  async chat({ system, content, maxAnswerTokens, stopped }: ChatRequest): Promise<string> {
    const { text } = await this.converse(
      {
        system,
        exchanges: [{ from: 'person', content: typeof content === 'string' ? [{ type: 'text', text: content }] : content }],
        tools: [],
        mayCallTools: false,
        maxAnswerTokens,
        stopped: stopped ?? this.lifetime,
        onText: () => undefined
      },
      timeoutMs
    )
    return text
  }

  async converse(conversation: Conversation, limitMs = converseTimeoutMs): Promise<Turn> {
    const { model } = this
    try {
      return await this.respond(conversation, limitMs)
    } catch (error) {
      if (!(error instanceof UnknownModel) || !this.mayChangeModel) throw error
      if (this.model === model) this.model = await this.session.chooseModelAgain(this.lifetime)
      if (this.model === model) throw error
      return this.respond(conversation, limitMs)
    }
  }

  embed(): Promise<Float32Array> {
    return Promise.reject(new Error('ChatGPT accounts have no embedding models.'))
  }

  private async respond(conversation: Conversation, limitMs: number): Promise<Turn> {
    const lifetime = lifetimeOf(this, conversation.stopped)
    const token = await this.session.accessToken()
    let response = await this.send(conversation, token, lifetime, limitMs)
    if (response.status === 401) {
      void response.body?.cancel().catch(() => undefined)
      response = await this.send(conversation, await this.session.accessToken(token), lifetime, limitMs)
    }
    if (response.ok) return this.readAnswer(response, lifetime, conversation.onText)

    const refusal = refusalOf(response, await readBody(response, lifetime))
    if (this.sendsEffort && fieldRefused(refusal) === 'reasoning_effort') {
      this.sendsEffort = false
      return this.respond(conversation, limitMs)
    }
    throw failureFor(refusal, { ...this.settings, model: this.model })
  }

  private send(
    { system, exchanges, tools, mayCallTools }: Conversation,
    token: string,
    lifetime: AbortSignal,
    limitMs: number
  ): Promise<Response> {
    const body = {
      model: this.model,
      instructions: system,
      input: exchanges.flatMap(toInputItems),
      ...(tools.length && {
        tools: [{ type: 'namespace', name: toolGroup, description: 'Look things up in the library.', tools: tools.map((tool) => ({ type: 'function', ...tool, strict: false })) }]
      }),
      ...(tools.length && !mayCallTools && { tool_choice: 'none' }),
      ...(this.sendsEffort && { reasoning: { effort: 'low' } }),
      store: false,
      stream: true
    }
    return sendToAi(this.fetcher, `${this.settings.baseUrl}/responses`, token, body, lifetime, limitMs)
  }

  private async readAnswer(response: Response, lifetime: AbortSignal, onText: (added: string) => void): Promise<Turn> {
    let text = ''
    const calls: ToolCall[] = []
    try {
      for await (const event of eventsOf(response)) {
        requireAlive(lifetime)
        if (event.type === 'response.output_text.delta') {
          const added = String(event.delta ?? '')
          text += added
          onText(added)
        }
        if (event.type === 'response.output_item.done') {
          const item = event.item as Record<string, unknown> | undefined
          if (item?.type === 'function_call') {
            calls.push({ id: String(item.call_id ?? ''), name: String(item.name ?? ''), input: String(item.arguments ?? '') })
          }
        }
        if (event.type === 'response.completed') return { text, calls }
        if (event.type === 'response.incomplete') throw new Error(cutShort)
        if (event.type === 'response.failed' || event.type === 'error') {
          const failure = event.type === 'error' ? event : event.response
          throw failureFor(
            { status: 500, retryAfterMs: 0, ...readError(failure) },
            { ...this.settings, model: this.model }
          )
        }
      }
    } catch (error) {
      throw streamFailure(error, lifetime)
    }
    throw new TemporaryError(cutShort)
  }
}

function toInputItems(exchange: Exchange): Record<string, unknown>[] {
  if (exchange.from === 'person') return [{ role: 'user', content: exchange.content.map(toInputPart) }]
  if (exchange.from === 'tool') return [{ type: 'function_call_output', call_id: exchange.callId, output: exchange.text }]
  return [
    ...(exchange.text ? [{ role: 'assistant', content: [{ type: 'output_text', text: exchange.text }] }] : []),
    ...exchange.calls.map(({ id, name, input }) => ({ type: 'function_call', call_id: id, namespace: toolGroup, name, arguments: input }))
  ]
}

function toInputPart(part: ChatPart): Record<string, string> {
  return part.type === 'text'
    ? { type: 'input_text', text: part.text }
    : { type: 'input_image', image_url: part.image_url.url }
}
