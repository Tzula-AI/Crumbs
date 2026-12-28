import { randomUUID } from 'node:crypto'
import { providerPresets } from '@shared/providers'
import type { ChatGptAccount, ChatGptRegistration, SettingsStore } from '../settings'
import { AccessNotGiven, listenForCallback, SignInRefused, unconfirmedSignIn } from './callback'
import { chooseModel } from './models'
import { newProof, randomToken } from './proof'
import { errorCodeOf, notFinished, requestJson } from './request'
import { verifyIdToken } from './idtoken'

interface SignInTools {
  fetcher: typeof fetch
  settings: SettingsStore
  openInBrowser(url: string): void
  signal: AbortSignal
}

const issuer = 'https://auth.openai.com'
const authorizeUrl = `${issuer}/api/accounts/authorize`
export const tokenUrl = `${issuer}/api/accounts/oauth/token`
export const revokeUrl = `${issuer}/api/accounts/oauth/revoke`
const keySetUrl = `${issuer}/.well-known/jwks.json`
export const resource = providerPresets.openai.baseUrl
export const planScope = 'chatgpt.tokens.use.direct'
const scopes = `openid profile email offline_access resource.invoke ${planScope}`
const uselessRegistration = /invalid_client|unauthorized_client/
const firstTimeClientId = 'dynamic_agent_client'

const needsPaidPlan = 'ChatGPT did not let Crumbs use this account. That takes a ChatGPT Go, Plus, Pro or Business plan. Choose another account, or use a key instead.'

class CodeRefused extends Error {}

export async function signInToChatGpt(tools: SignInTools): Promise<ChatGptAccount> {
  try {
    return await authorize(tools, { ext_agent_host_id: tools.settings.agentHostId(() => `urn:uuid:${randomUUID()}`) })
  } catch (error) {
    if (!(error instanceof CodeRefused)) throw error
    return authorize(tools, {}).catch((again: unknown) => {
      if (!(again instanceof CodeRefused || again instanceof AccessNotGiven)) throw again
      tools.settings.saveRegistration(null)
      throw new Error(needsPaidPlan)
    })
  }
}

async function authorize({ fetcher, settings, openInBrowser, signal }: SignInTools, host: { ext_agent_host_id?: string }): Promise<ChatGptAccount> {
  const registration = settings.registration()
  const proof = newProof()
  const state = randomToken()
  const nonce = randomToken()
  const listener = await listenForCallback({ host: '127.0.0.1', state, denialMayOmitState: false })
  try {
    signal.throwIfAborted()
    const { redirectUri } = listener
    openInBrowser(
      `${authorizeUrl}?${new URLSearchParams({
        client_id: registration?.clientId ?? firstTimeClientId,
        ...(!registration && { agent_name_hint: 'Crumbs' }),
        ...(registration?.needsConsent && { prompt: 'consent' }),
        ...host,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: scopes,
        resource,
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: proof.challenge
      })}`
    )
    const answer = await untilAborted(listener.answer, signal).catch((error: unknown) => {
      if (registration && error instanceof SignInRefused) settings.saveRegistration(null)
      throw error
    })
    const { code, clientId } = readAnswer(answer, registration)
    if (!registration) settings.saveRegistration({ clientId, subject: '', needsConsent: false })

    const { status, reply } = await requestJson(fetcher, tokenUrl, {
      signal,
      form: {
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: proof.verifier,
        redirect_uri: redirectUri,
        resource
      }
    })
    if (status !== 200) {
      const reason = errorCodeOf(reply)
      if (uselessRegistration.test(reason)) settings.saveRegistration(null)
      const { message } = notFinished('code', status, reply)
      throw reason === 'invalid_grant' ? new CodeRefused(message) : new Error(message)
    }

    const keySet = await requestJson(fetcher, keySetUrl, { signal })
    const identity = verifyIdToken(String(reply.id_token ?? ''), keySet.reply, { issuer, clientId, nonce })
    if (!identity) throw new Error(unconfirmedSignIn)
    if (registration?.subject && registration.subject !== identity.subject) {
      settings.saveRegistration(null)
      throw new Error('This is a different ChatGPT account. Try again to use it.')
    }

    const canUsePlan = String(reply.scope ?? '').split(' ').includes(planScope)
    settings.saveRegistration({ clientId, subject: identity.subject, needsConsent: !canUsePlan })
    if (!canUsePlan) throw new Error('ChatGPT did not let Crumbs use your plan. Try again and allow it.')
    const tokens = readTokens(reply)
    if (!tokens) throw notFinished('token', status, reply)
    const model = await chooseModel(fetcher, tokens.accessToken, signal)
    return { clientId, email: identity.email, refreshToken: '', ...tokens, model }
  } finally {
    listener.close()
  }
}

export function readTokens(
  reply: Record<string, unknown>
): { accessToken: string; refreshToken?: string; expiresAt: number; renewsAfter: number } | null {
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: seconds, earliest_refresh_at: earliest } = reply
  if (typeof accessToken !== 'string' || !/^[\x21-\x7e]+$/.test(accessToken)) return null
  return {
    accessToken,
    ...(typeof refreshToken === 'string' && refreshToken && { refreshToken }),
    expiresAt: Date.now() + (Number(seconds) > 0 ? Number(seconds) : 3600) * 1000,
    renewsAfter: timeOf(earliest)
  }
}

function timeOf(value: unknown): number {
  const seconds = typeof value === 'number' || /^\d+$/.test(String(value)) ? Number(value) : NaN
  const time = Number.isNaN(seconds) ? Date.parse(String(value)) : seconds < 1e12 ? seconds * 1000 : seconds
  return Number.isFinite(time) ? time : 0
}

export async function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise: aborted, reject } = Promise.withResolvers<never>()
  const stop = () => reject(signal.reason)
  if (signal.aborted) stop()
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

function readAnswer(answer: URLSearchParams, registration: ChatGptRegistration | null): { code: string; clientId: string } {
  const code = answer.get('code')
  const answeredClientId = answer.get('client_id')
  const clientId = registration?.clientId ?? answeredClientId
  const isTrusted =
    (answer.get('iss') ?? issuer) === issuer &&
    clientId !== firstTimeClientId &&
    (answeredClientId ?? clientId) === clientId
  if (!code || !clientId || !isTrusted) throw new Error(unconfirmedSignIn)
  return { code, clientId }
}
