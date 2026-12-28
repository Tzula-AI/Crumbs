import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { goodDescription } from './helpers'

export interface SentRequest {
  url: string
  method: string
  authorization: string | null
  body: string
}

type Fields = Record<string, unknown>

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const strangerKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

export class FakeAccounts {
  readonly requests: SentRequest[] = []
  readonly opened: URL[] = []
  readonly pages: { status: number; text: string }[] = []
  readonly tokens = new Set<string>()
  readonly revoked: string[] = []

  subject = 'user-1'
  email = 'ana@example.com'
  scope = 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke'
  expiresIn = 3600
  header: Fields = {}
  claims: Fields = {}
  signer: KeyObject = privateKey
  tamper: (idToken: string) => string = (idToken) => idToken
  models: unknown = [
    { slug: 'gpt-6.2-sol', visibility: 'list' },
    { slug: 'gpt-6-luna', visibility: 'list' }
  ]
  changeCallback: (callback: URL) => void = () => undefined
  extraTokenFields: Fields = {}
  beforeModels: () => Response | void = () => undefined
  beforeToken: () => Response | void = () => undefined
  beforeRefresh: () => Promise<Response | void> = async () => undefined
  respond: (body: Fields) => Response | Promise<Response> = () => answerStream(JSON.stringify(goodDescription))
  browser: (url: URL) => unknown = (url) => this.approve(url)

  private readonly codes = new Map<string, URLSearchParams>()
  private accessToken = ''
  private refreshToken = ''
  private issued = 0

  readonly openInBrowser = (address: string): void => {
    const url = new URL(address)
    this.opened.push(url)
    void this.browser(url)
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = String(input)
    const body = String(init?.body ?? '')
    const authorization = new Headers(init?.headers).get('authorization')
    this.requests.push({ url, method: init?.method ?? 'GET', authorization, body })
    switch (url) {
      case 'https://auth.openai.com/.well-known/jwks.json':
        return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] })
      case 'https://auth.openai.com/api/accounts/oauth/token':
        return this.token(new URLSearchParams(body))
      case 'https://auth.openai.com/api/accounts/oauth/revoke':
        this.revoked.push(new URLSearchParams(body).get('token')!)
        return new Response('')
      case 'https://api.openai.com/v1/models':
        return this.beforeModels() ?? (this.accepts(authorization) ? Response.json({ models: this.models }) : refused())
      case 'https://api.openai.com/v1/responses':
        return this.accepts(authorization) ? this.respond(JSON.parse(body)) : refused()
      case 'https://openrouter.ai/api/v1/auth/keys':
        return this.openRouterKey(JSON.parse(body))
      case 'https://openrouter.ai/api/v1/chat/completions':
        return Response.json({ choices: [{ message: { content: JSON.stringify(goodDescription) } }] })
      case 'https://openrouter.ai/api/v1/embeddings':
        return Response.json({ data: [{ embedding: [1, 0] }] })
      default:
        return new Response('', { status: 404 })
    }
  }

  callbackFor(url: URL): URL {
    const asked = url.searchParams
    const code = randomUUID()
    this.codes.set(code, asked)
    const callback = new URL(asked.get('redirect_uri') ?? asked.get('callback_url')!)
    callback.searchParams.set('code', code)
    callback.searchParams.set('state', asked.get('state')!)
    if (asked.get('client_id') === 'dynamic_agent_client') callback.searchParams.set('client_id', 'oaiapp_1')
    this.changeCallback(callback)
    return callback
  }

  async approve(url: URL): Promise<void> {
    await this.visit(this.callbackFor(url))
  }

  async deny(url: URL): Promise<void> {
    const asked = url.searchParams
    const callback = new URL(asked.get('redirect_uri') ?? asked.get('callback_url')!)
    callback.searchParams.set('error', 'access_denied')
    if (asked.has('redirect_uri')) callback.searchParams.set('state', asked.get('state')!)
    await this.visit(callback)
  }

  async visit(url: URL | string): Promise<void> {
    const response = await fetch(url)
    this.pages.push({ status: response.status, text: await response.text() })
  }

  endSession(): void {
    this.accessToken = ''
    this.refreshToken = ''
  }

  expireAccessToken(): void {
    this.accessToken = ''
  }

  countOf(path: string): number {
    return this.requests.filter(({ url }) => url.endsWith(path)).length
  }

  private accepts(authorization: string | null): boolean {
    return this.accessToken !== '' && authorization === `Bearer ${this.accessToken}`
  }

  private async token(form: URLSearchParams): Promise<Response> {
    if (form.get('resource') !== 'https://api.openai.com/v1') return refused(400, 'invalid_target')
    if (form.get('grant_type') === 'refresh_token') {
      const early = await this.beforeRefresh()
      if (early) return early
      const isCurrent = this.refreshToken !== '' && form.get('refresh_token') === this.refreshToken
      return isCurrent ? Response.json(this.newTokens()) : refused(400, 'refresh_token_reused')
    }
    const failure = this.beforeToken()
    if (failure) return failure
    const asked = this.takeCode(form.get('code'))
    const isRight =
      asked &&
      challengeOf(form.get('code_verifier') ?? '') === asked.get('code_challenge') &&
      form.get('redirect_uri') === asked.get('redirect_uri') &&
      form.get('client_id') === 'oaiapp_1'
    if (!isRight) return refused(400, 'invalid_grant')
    return Response.json({ ...this.newTokens(), id_token: this.idToken(asked.get('nonce')!) })
  }

  private openRouterKey(asked: Fields): Response {
    const authorization = this.takeCode(String(asked.code))
    const isRight =
      asked.code_challenge_method === 'S256' &&
      authorization?.get('code_challenge') === challengeOf(String(asked.code_verifier))
    if (!isRight) return refused(403, 'invalid_code')
    this.tokens.add('openrouter-secret-key')
    return Response.json({ key: 'openrouter-secret-key' })
  }

  private takeCode(code: string | null): URLSearchParams | undefined {
    const asked = this.codes.get(code ?? '')
    this.codes.delete(code ?? '')
    return asked
  }

  private newTokens(): Fields {
    this.issued++
    this.accessToken = `access-secret-${this.issued}`
    this.refreshToken = `refresh-secret-${this.issued}`
    this.tokens.add(this.accessToken).add(this.refreshToken)
    return {
      access_token: this.accessToken,
      refresh_token: this.refreshToken,
      token_type: 'Bearer',
      expires_in: this.expiresIn,
      scope: this.scope,
      ...this.extraTokenFields
    }
  }

  private idToken(nonce: string): string {
    const now = Math.floor(Date.now() / 1000)
    const head = encode({ alg: 'RS256', kid: 'k1', ...this.header })
    const claims = encode({
      iss: 'https://auth.openai.com',
      aud: 'oaiapp_1',
      sub: this.subject,
      email: this.email,
      nonce,
      iat: now,
      exp: now + 3600,
      ...this.claims
    })
    const signature = sign('RSA-SHA256', Buffer.from(`${head}.${claims}`), this.signer).toString('base64url')
    const idToken = this.tamper(`${head}.${claims}.${signature}`)
    this.tokens.add(idToken)
    return idToken
  }
}

export function useStrangerKey(accounts: FakeAccounts): void {
  accounts.signer = strangerKey
}

export function changeClaimsKeepingSignature(idToken: string): string {
  const [head, claims, signature] = idToken.split('.')
  const changed = { ...JSON.parse(Buffer.from(claims, 'base64url').toString()), email: 'eve@example.com' }
  return `${head}.${encode(changed)}.${signature}`
}

export function dropSignature(idToken: string): string {
  const [, claims] = idToken.split('.')
  return `${encode({ alg: 'none', kid: 'k1' })}.${claims}.`
}

export function eventStream(events: Fields[]): Response {
  const text = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  const body = new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7))
      controller.close()
    }
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

export function answerStream(text: string): Response {
  const half = Math.floor(text.length / 2)
  return eventStream([
    { type: 'response.created' },
    { type: 'response.output_text.delta', delta: text.slice(0, half) },
    { type: 'response.output_text.delta', delta: text.slice(half) },
    { type: 'response.completed', response: { status: 'completed' } }
  ])
}

export function refused(status = 401, code = 'invalid_token'): Response {
  return Response.json({ error: { code, message: 'No.' } }, { status })
}
