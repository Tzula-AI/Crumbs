import { TemporaryError } from '../worker'

interface JsonRequest {
  signal?: AbortSignal
  timeoutMs?: number
  bearer?: string
  headers?: Record<string, string>
  form?: Record<string, string>
  json?: unknown
}

const defaultTimeoutMs = 20_000

export async function requestJson(
  fetcher: typeof fetch,
  url: string,
  { signal, timeoutMs = defaultTimeoutMs, bearer, headers, form, json }: JsonRequest
): Promise<{ status: number; reply: Record<string, unknown> }> {
  const timeout = AbortSignal.timeout(timeoutMs)
  let status: number
  let text: string
  try {
    const response = await fetcher(url, {
      method: form || json ? 'POST' : 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'crumbs/0.1',
        ...headers,
        ...(bearer && { authorization: `Bearer ${bearer}` }),
        ...(form && { 'content-type': 'application/x-www-form-urlencoded' }),
        ...(json !== undefined && { 'content-type': 'application/json' })
      },
      body: form ? new URLSearchParams(form).toString() : json === undefined ? undefined : JSON.stringify(json),
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    status = response.status
    text = await response.text()
  } catch {
    signal?.throwIfAborted()
    throw new TemporaryError('The service could not be reached. Try again.')
  }
  if (status === 429 || status >= 500) throw new TemporaryError('The service is not working right now. Try again.')
  try {
    const reply: unknown = JSON.parse(text)
    return { status, reply: typeof reply === 'object' && reply !== null ? (reply as Record<string, unknown>) : {} }
  } catch {
    return { status, reply: {} }
  }
}

export function notFinished(step: string, status: number, reply: Record<string, unknown>): Error {
  const reason = [step, status, errorCodeOf(reply).replace(/[^\w.-]/g, '').slice(0, 60)].filter(Boolean).join(', ')
  return new Error(`ChatGPT did not finish the sign-in (${reason}). Try again.`)
}

export function errorCodeOf(reply: Record<string, unknown>): string {
  const { error } = reply
  if (typeof error === 'string') return error
  return String((error as { code?: unknown } | null | undefined)?.code ?? '')
}
