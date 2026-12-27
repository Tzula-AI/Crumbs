import { TemporaryError } from '../worker'

const maxRetryAfterMs = 60_000

export function fieldRefused(response: Response, body: string): string {
  if (response.status !== 400 && response.status !== 422) return ''
  const { param, message } = readError(body)
  if (param === 'max_tokens' || /\bmax_completion_tokens\b/.test(message)) return 'max_tokens'
  return param === 'reasoning_effort' || /\breasoning_effort\b/.test(message) ? 'reasoning_effort' : ''
}

export function failureFor(response: Response, body: string, model: string): Error {
  const { status } = response
  const { code, message } = readError(body)
  const retryAfterMs = Math.min(Math.max(Number(response.headers.get('retry-after')) || 0, 0) * 1000, maxRetryAfterMs)

  const isOutOfCredit =
    (status === 402 && !retryAfterMs) ||
    /credit_balance|insufficient_quota|spend_limit|usage_limit|billing/.test(code) ||
    /credit balance|insufficient (credit|balance|quota|funds)|exceeded your current quota|\bbudget\b/i.test(message)
  if (isOutOfCredit && status < 500) return new Error('The AI account has no credit left or reached its limit.')
  if (status === 429 || status === 408 || status === 402) {
    return new TemporaryError('The AI service is busy. Try again later.', retryAfterMs)
  }
  if (status >= 500) return new TemporaryError('The AI service is not working right now.')
  if (status === 401) return new Error('The key was not accepted.')
  if (status === 403) return new Error('The key is not allowed to use this model.')

  const isAboutPictures = /\b(images?|vision|multimodal)\b/i.test(message)
  if (isAboutPictures && /support|accept/i.test(message)) return new Error(noPictures(model))
  const isUnknownModel =
    /model_not_found/.test(code) ||
    /\bmodel\b.*\b(not found|not exist|unknown|invalid|not a valid)|\b(unknown|invalid|not a valid) model\b|^model:/i.test(message)
  if (isUnknownModel) return new Error(`The model "${model}" was not found. You can change it in Settings.`)
  if (status === 404 || status === 405 || status < 400) {
    return new Error('No AI service was found at this address. Check it in Settings.')
  }
  return new Error('The AI service could not read this item.')
}

export function noPictures(model: string): string {
  return `The model "${model}" can not read pictures. You can change it in Settings.`
}

function readError(body: string): { code: string; param: string; message: string } {
  let error: unknown = body.slice(0, 1000)
  try {
    const reply = JSON.parse(body) as { error?: unknown } | null
    error = reply?.error ?? reply
  } catch {}
  if (typeof error !== 'object' || error === null) return { code: '', param: '', message: String(error) }
  const fields = error as Record<string, unknown>
  return {
    code: `${fields.code ?? ''} ${fields.type ?? ''}`,
    param: String(fields.param ?? ''),
    message: String(fields.message ?? '')
  }
}
