import { TemporaryError } from '../worker'
import type { AiSettings, ToolCall, Turn } from './client'
import { eventsOf } from './events'
import { failureFor, readError } from './failure'
import { requireAlive, unreachable } from './request'

interface CompletionChoice {
  message?: { content?: unknown; tool_calls?: unknown }
  delta?: { content?: unknown; tool_calls?: unknown }
  finish_reason?: unknown
}

interface CompletionCall {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

export const cutShort = 'The AI answer was cut short. Try again.'

export async function readStreamedTurn(
  response: Response,
  lifetime: AbortSignal,
  settings: AiSettings,
  onText: (added: string) => void
): Promise<Turn> {
  let text = ''
  let hasEnded = false
  const calls: ToolCall[] = []
  try {
    for await (const event of eventsOf(response)) {
      requireAlive(lifetime)
      if (event.error) throw failureFor({ status: 500, retryAfterMs: 0, ...readError(event) }, settings)
      const choice = choiceOf(event)
      const added = choice?.delta?.content
      if (typeof added === 'string' && added) {
        text += added
        onText(added)
      }
      for (const part of callsIn(choice?.delta?.tool_calls)) {
        const index = part.index ?? (part.id ? calls.length : calls.length - 1)
        const call = (calls[index] ??= { id: '', name: '', input: '' })
        call.id ||= part.id ?? ''
        call.name ||= part.function?.name ?? ''
        call.input += part.function?.arguments ?? ''
      }
      if (choice?.finish_reason || event.type === 'finished') hasEnded = true
    }
  } catch (error) {
    throw streamFailure(error, lifetime)
  }
  requireAlive(lifetime)
  if (!hasEnded) throw new TemporaryError(cutShort)
  return { text, calls: calls.filter(({ name }) => name) }
}

export function turnOf(reply: unknown): Turn {
  const message = choiceOf(reply)?.message
  const calls = callsIn(message?.tool_calls).map((call) => ({
    id: call.id ?? '',
    name: call.function?.name ?? '',
    input: call.function?.arguments ?? ''
  }))
  return { text: typeof message?.content === 'string' ? message.content : '', calls: calls.filter(({ name }) => name) }
}

export function streamFailure(error: unknown, lifetime: AbortSignal): unknown {
  requireAlive(lifetime)
  const hasLostConnection = error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
  return hasLostConnection ? unreachable() : error
}

function choiceOf(reply: unknown): CompletionChoice | undefined {
  if (typeof reply !== 'object' || reply === null || !('choices' in reply) || !Array.isArray(reply.choices)) return undefined
  const [choice]: (CompletionChoice | undefined)[] = reply.choices
  return choice
}

function callsIn(calls: unknown): CompletionCall[] {
  return Array.isArray(calls) ? (calls as CompletionCall[]) : []
}
