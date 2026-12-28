import { TemporaryError } from '../worker'
import type { AiClient } from './client'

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
