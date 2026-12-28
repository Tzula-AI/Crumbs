import { signInAgainError, usageLimitError } from '../settings'
import { TemporaryError } from '../worker'
import type { AiSettings } from './client'

const maxRetryAfterMs = 60_000
export const refusedByService = 'The AI service could not read this item.'

export interface Refusal {
  status: number
  retryAfterMs: number
  code: string
  param: string
  message: string
}

export class UsageLimitReached extends Error {
  constructor() {
    super(usageLimitError)
  }
}

export class UnknownModel extends Error {}

export function refusalOf(response: Response, body: string): Refusal {
  const retryAfterMs = Math.min(Math.max(Number(response.headers.get('retry-after')) || 0, 0) * 1000, maxRetryAfterMs)
  let reply: unknown = body.slice(0, 1000)
  try {
    reply = JSON.parse(body)
  } catch {}
  return { status: response.status, retryAfterMs, ...readError(reply) }
}

export function fieldRefused({ status, param, message }: Refusal): string {
  if (status !== 400 && status !== 404 && status !== 422) return ''
  if (param === 'max_tokens' || /\bmax_completion_tokens\b/.test(message)) return 'max_tokens'
  if (/^reasoning/.test(param) || /\breasoning[._]effort\b/.test(message)) return 'reasoning_effort'
  if (/^tool/.test(param) || /\btools?\b|\bfunction[ _-]call/i.test(message)) return 'tools'
  return param === 'stream' || /\bstream(ing)?\b/i.test(message) ? 'stream' : ''
}

export function failureFor(
  { status, retryAfterMs, code, message }: Refusal,
  { provider, access, model }: Pick<AiSettings, 'provider' | 'access' | 'model'>
): Error {
  const isAccount = access === 'account'
  if (/subscription_sharing_usage_limit_exceeded/.test(code)) return new UsageLimitReached()
  if (/subscription_sharing_user_not_eligible/.test(code)) {
    return new Error('This ChatGPT account can not be used in other apps. Use a key instead.')
  }

  const isOutOfCredit =
    (status === 402 && !retryAfterMs) ||
    /credit_balance|insufficient_quota|spend_limit|usage_limit|billing/.test(code) ||
    /credit balance|insufficient (credit|balance|quota|funds)|exceeded your current quota|\bbudget\b/i.test(message)
  if (isOutOfCredit && status < 500) return new Error('The AI account has no credit left or reached its limit.')
  if (status === 429 || status === 408 || status === 402) {
    return new TemporaryError('The AI service is busy. Try again later.', retryAfterMs)
  }
  if (status >= 500) return new TemporaryError('The AI service is not working right now.')
  if (status === 401 && isAccount) return new Error(provider === 'openai' ? signInAgainError : 'Sign in to OpenRouter again.')
  if (status === 401) return new Error('The key was not accepted.')
  if (status === 403) return new Error(`The ${isAccount ? 'account' : 'key'} is not allowed to use this model.`)

  const isAboutPictures = /\b(images?|vision|multimodal)\b/i.test(message)
  if (isAboutPictures && /support|accept/i.test(message)) return new Error(noPictures(model))
  const isUnknownModel =
    /model_not_found/.test(code) ||
    /\bmodel\b.*\b(not found|not exist|unknown|invalid|not a valid)|\b(unknown|invalid|not a valid) model\b|^model:/i.test(message)
  if (isUnknownModel) return new UnknownModel(`The model "${model}" was not found. You can change it in Settings.`)
  if (status === 404 || status === 405 || status < 400) {
    return new Error('No AI service was found at this address. Check it in Settings.')
  }
  return new Error(refusedByService)
}

export function noPictures(model: string): string {
  return `The model "${model}" can not read pictures. You can change it in Settings.`
}

export function readError(reply: unknown): Pick<Refusal, 'code' | 'param' | 'message'> {
  const error = (reply as { error?: unknown } | null)?.error ?? reply
  if (typeof error !== 'object' || error === null) return { code: '', param: '', message: String(error) }
  const fields = error as Record<string, unknown>
  return {
    code: `${fields.code ?? ''} ${fields.type ?? ''}`,
    param: String(fields.param ?? ''),
    message: String(fields.message ?? fields.detail ?? '')
  }
}
