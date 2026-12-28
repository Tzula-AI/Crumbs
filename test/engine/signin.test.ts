import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import {
  answerStream,
  changeClaimsKeepingSignature,
  dropSignature,
  eventStream,
  FakeAccounts,
  refused,
  useStrangerKey
} from './fake-accounts'
import { eventually, exampleAi, fakePng, fullAnswer, goodDescription, settled, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
let accounts: FakeAccounts
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  accounts = new FakeAccounts()
  space = testSpace({ fetch: accounts.fetch, openInBrowser: accounts.openInBrowser })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
  expectTokensOnlyAtTheirOwners()
})

const signInAgain = 'Sign in to ChatGPT again.'
const usageLimit = 'Your ChatGPT usage limit is reached. Manage it in ChatGPT.'
const saveNote = async (engine: Engine, text = 'Draft') => (await engine.save({ kind: 'text', text })).id

function expectTokensOnlyAtTheirOwners(): void {
  const secrets = [...accounts.tokens]
  for (const { url, authorization, body } of accounts.requests) {
    const sent = secrets.filter((secret) => `${authorization} ${body}`.includes(secret))
    const isOpenRouter = new URL(url).hostname === 'openrouter.ai'
    for (const secret of sent) expect(secret.startsWith('openrouter-')).toBe(isOpenRouter)
    expect(['auth.openai.com', 'api.openai.com', 'openrouter.ai']).toContain(new URL(url).hostname)
    expect(secrets.some((secret) => url.includes(secret))).toBe(false)
  }
  for (const url of accounts.opened) expect(secrets.some((secret) => url.href.includes(secret))).toBe(false)
}

async function isListening(redirectUri: string): Promise<boolean> {
  return fetch(redirectUri).then(
    () => true,
    () => false
  )
}

function redirectOf(url: URL): string {
  return url.searchParams.get('redirect_uri') ?? url.searchParams.get('callback_url')!
}

test('signing in with ChatGPT switches to the account and reads items with it', async () => {
  const engine = await space.open()
  const settings = await engine.signInToAi('openai')
  expect(settings).toMatchObject({
    aiProvider: 'openai',
    aiAccess: 'account',
    aiAccountName: 'ana@example.com',
    aiModel: 'gpt-6-luna',
    embedModel: '',
    hasKey: false
  })
  const asked = accounts.opened[0].searchParams
  expect(accounts.opened[0].origin + accounts.opened[0].pathname).toBe('https://auth.openai.com/api/accounts/authorize')
  expect(Object.fromEntries(asked)).toMatchObject({
    client_id: 'dynamic_agent_client',
    agent_name_hint: 'Crumbs',
    response_type: 'code',
    scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    resource: 'https://api.openai.com/v1',
    code_challenge_method: 'S256'
  })
  expect(asked.get('ext_agent_host_id')).toMatch(/^urn:uuid:[0-9a-f-]{36}$/)
  expect(asked.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
  await eventually(() => accounts.pages.length === 1)
  expect(accounts.pages).toMatchObject([
    { status: 200, text: expect.stringContaining('You can close this tab and go back to Crumbs.') }
  ])
  expect(await isListening(redirectOf(accounts.opened[0]))).toBe(false)

  const { id } = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', title: 'Quiet corner' })
  const sent = JSON.parse(accounts.requests.find(({ url }) => url.endsWith('/responses'))!.body)
  expect(sent).toMatchObject({
    model: 'gpt-6-luna',
    store: false,
    stream: true,
    instructions: expect.stringContaining('untrusted'),
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_image', image_url: expect.stringContaining('data:image/png;base64,') },
          { type: 'input_text', text: expect.any(String) }
        ]
      }
    ]
  })
  expect(Object.keys(sent).filter((name) => name.startsWith('max_'))).toEqual([])
  expect(accounts.countOf('/embeddings')).toBe(0)
})

test('tokens are neither shown in settings nor readable in the library folder', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  await engine.signInToAi('openrouter')
  const shown = JSON.stringify(await engine.settings())
  await engine.close()
  const stored = readFileSync(join(space.dir, 'crumbs.db')).toString('latin1')
  for (const secret of accounts.tokens) {
    expect(shown).not.toContain(secret)
    expect(stored).not.toContain(secret)
  }
})

test('a ChatGPT sign-in survives a restart', async () => {
  const first = await space.open()
  const before = await first.signInToAi('openai')
  await first.close()
  const second = await space.open()
  expect(await second.settings()).toEqual(before)
  expect(await settled(second, await saveNote(second))).toMatchObject({ ai: 'ready' })
  expect(accounts.countOf('/oauth/token')).toBe(1)
})

test('search without embeddings asks the ChatGPT account for related words', async () => {
  accounts.respond = (body) =>
    answerStream(JSON.stringify(JSON.stringify(body.input).includes('search') ? { words: ['desk'] } : goodDescription))
  const engine = await space.open()
  await engine.signInToAi('openai')
  await settled(engine, await saveNote(engine))
  expect(await titles(fullAnswer(engine, { text: 'place to write' }))).toEqual(['Quiet corner'])
})

test.each([
  ['signed by someone else', () => useStrangerKey(accounts)],
  ['changed after signing', () => (accounts.tamper = changeClaimsKeepingSignature)],
  ['without a signature', () => (accounts.tamper = dropSignature)],
  ['with an unknown key', () => (accounts.header = { kid: 'k2' })],
  ['with another algorithm', () => (accounts.header = { alg: 'HS256' })],
  ['from another issuer', () => (accounts.claims = { iss: 'https://evil.example' })],
  ['for another app', () => (accounts.claims = { aud: 'oaiapp_2' })],
  ['shared with another app', () => (accounts.claims = { aud: ['oaiapp_1', 'oaiapp_2'] })],
  ['that expired', () => (accounts.claims = { exp: Math.floor(Date.now() / 1000) - 600 })],
  ['without an expiry', () => (accounts.claims = { exp: undefined })],
  ['with another nonce', () => (accounts.claims = { nonce: 'replayed' })],
  ['without a subject', () => (accounts.claims = { sub: '' })],
  ['that is not a token', () => (accounts.tamper = () => 'nonsense')]
])('an ID token %s is refused and nothing changes', async (_name, arrange) => {
  arrange()
  const engine = await space.open({ privateAi: exampleAi })
  const before = await engine.settings()
  await expect(engine.signInToAi('openai')).rejects.toThrow('This sign-in could not be confirmed. Try again.')
  expect(await engine.settings()).toEqual(before)
  expect(accounts.countOf('/models')).toBe(0)
})

test.each(['openai', 'openrouter'] as const)('denied, wrong-state and missing-code answers end the %s sign-in plainly', async (provider) => {
  const engine = await space.open()
  const before = await engine.settings()
  accounts.browser = (url) => accounts.deny(url)
  await expect(engine.signInToAi(provider)).rejects.toThrow('Access was not given. Nothing has changed.')
  accounts.browser = (url) => accounts.approve(url)

  for (const change of [
    (callback: URL) => callback.searchParams.set('state', 'guessed'),
    (callback: URL) => callback.searchParams.delete('state'),
    (callback: URL) => callback.searchParams.append('state', 'second'),
    (callback: URL) => callback.searchParams.delete('code')
  ]) {
    accounts.changeCallback = change
    await expect(engine.signInToAi(provider)).rejects.toThrow('This sign-in could not be confirmed. Try again.')
  }
  expect(await engine.settings()).toEqual(before)
  expect(accounts.requests).toEqual([])
  for (const url of accounts.opened) expect(await isListening(redirectOf(url))).toBe(false)
})

test('an answer from another issuer or without an issued client is refused', async () => {
  const engine = await space.open()
  for (const change of [
    (callback: URL) => callback.searchParams.set('iss', 'https://evil.example'),
    (callback: URL) => callback.searchParams.delete('client_id'),
    (callback: URL) => callback.searchParams.set('client_id', 'dynamic_agent_client')
  ]) {
    accounts.changeCallback = change
    await expect(engine.signInToAi('openai')).rejects.toThrow('could not be confirmed')
  }
  expect(accounts.requests).toEqual([])
})

test('an answer that belongs to an earlier sign-in is refused', async () => {
  const engine = await space.open()
  let earlier: URL | undefined
  accounts.browser = (url) => (earlier = accounts.callbackFor(url))
  const abandoned = engine.signInToAi('openai')
  const outcome = expect(abandoned).rejects.toThrow('Sign-in was cancelled.')
  await eventually(() => earlier !== undefined)
  accounts.browser = (url) => {
    const replayed = new URL(redirectOf(url))
    replayed.search = earlier!.search
    return accounts.visit(replayed)
  }
  await expect(engine.signInToAi('openai')).rejects.toThrow('could not be confirmed')
  await outcome
  expect(accounts.requests).toEqual([])
})

test('the listener ignores other paths, methods and host names', async () => {
  const engine = await space.open()
  const statuses: (number | undefined)[] = []
  const ask = (address: string, method: string, host: string) => {
    const { promise, resolve } = Promise.withResolvers<void>()
    request(address, { method, headers: { host } }, (response) => {
      statuses.push(response.statusCode)
      response.resume().on('end', resolve)
    }).end()
    return promise
  }
  accounts.browser = async (url) => {
    const callback = accounts.callbackFor(url)
    await ask(new URL(`/other${callback.search}`, callback).href, 'GET', callback.host)
    await ask(new URL(`/auth/callback/${callback.search}`, callback).href, 'GET', callback.host)
    await ask(callback.href, 'POST', callback.host)
    await ask(callback.href, 'GET', 'evil.example')
    await accounts.visit(callback)
  }
  await engine.signInToAi('openai')
  expect(statuses).toEqual([404, 404, 404, 404])
})

test('sign-in can be cancelled, times out, and ends when the app closes', async () => {
  accounts.browser = () => undefined
  const engine = await space.open({}, { signInLimitMs: 60 })
  await expect(engine.signInToAi('openrouter')).rejects.toThrow('Sign-in took too long. Try again.')

  const cancelled = engine.signInToAi('openai')
  const outcome = expect(cancelled).rejects.toThrow('Sign-in was cancelled.')
  await engine.cancelAiSignIn()
  await outcome
  await engine.close()

  const patient = await space.open()
  const interrupted = expect(patient.signInToAi('openai')).rejects.toThrow('Sign-in was cancelled.')
  const openedBefore = accounts.opened.length
  await eventually(() => accounts.opened.length > openedBefore)
  await patient.close()
  await interrupted
  for (const url of accounts.opened) expect(await isListening(redirectOf(url))).toBe(false)
})

test('the current service keeps working until a sign-in succeeds', async () => {
  let approve = () => {}
  accounts.browser = (url) => (approve = () => void accounts.approve(url))
  const engine = await space.open({ privateAi: exampleAi })
  const before = await engine.settings()
  const signingIn = engine.signInToAi('openrouter')
  await eventually(() => accounts.opened.length === 1)
  expect(await engine.settings()).toEqual(before)
  approve()
  expect(await signingIn).toMatchObject({ aiProvider: 'openrouter', aiAccess: 'account' })
})

test('a sign-in without permission to use the plan is refused, and consent is asked for next time', async () => {
  const fullScope = accounts.scope
  accounts.scope = 'openid email'
  const engine = await space.open()
  await expect(engine.signInToAi('openai')).rejects.toThrow('did not let Crumbs use your plan')
  expect(await engine.settings()).toMatchObject({ aiProvider: 'not-chosen', aiAccountName: '' })
  accounts.scope = fullScope
  await engine.signInToAi('openai')
  expect(accounts.opened[1].searchParams.get('prompt')).toBe('consent')
  expect(accounts.opened[1].searchParams.get('client_id')).toBe('oaiapp_1')
})

test('signing out revokes the session, and signing in again reuses the registration', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  expect(await engine.signOutOfAi('openai')).toMatchObject({ aiProvider: 'openai', aiAccess: 'key', aiAccountName: '', hasKey: false })
  expect(accounts.revoked).toEqual(['refresh-secret-1'])
  expect(await engine.save({ kind: 'text', text: 'Quiet' })).toMatchObject({ ai: 'off' })

  expect(await engine.signInToAi('openai')).toMatchObject({ aiAccess: 'account' })
  const [first, second] = accounts.opened.map((url) => url.searchParams)
  expect(second.get('client_id')).toBe('oaiapp_1')
  expect(second.has('agent_name_hint')).toBe(false)
  expect(second.get('ext_agent_host_id')).toBe(first.get('ext_agent_host_id'))
  expect(second.get('state')).not.toBe(first.get('state'))
  expect(second.get('nonce')).not.toBe(first.get('nonce'))
  expect(second.get('code_challenge')).not.toBe(first.get('code_challenge'))
})

test('another ChatGPT account is not mixed with the first, and works on the next try', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.subject = 'user-2'
  accounts.email = 'bo@example.com'
  await expect(engine.signInToAi('openai')).rejects.toThrow('This is a different ChatGPT account.')
  expect(await engine.settings()).toMatchObject({ aiAccountName: 'ana@example.com' })
  expect(await engine.signInToAi('openai')).toMatchObject({ aiAccountName: 'bo@example.com' })
  expect(accounts.opened[2].searchParams.get('client_id')).toBe('dynamic_agent_client')
})

test('account and key are kept apart and can be switched', async () => {
  const engine = await space.open()
  await expect(engine.updateSettings({ aiProvider: 'openai', aiAccess: 'account' })).rejects.toThrow('Sign in first.')
  await engine.signInToAi('openai')
  await expect(engine.updateSettings({ aiAccess: 'key' })).rejects.toThrow('Add a key first.')
  expect(await engine.updateSettings({ aiKey: 'pasted-key' })).toMatchObject({ aiAccess: 'account', hasKey: true })
  expect(await engine.updateSettings({ aiAccess: 'key' })).toMatchObject({
    aiAccess: 'key',
    aiAccountName: 'ana@example.com',
    embedModel: 'text-embedding-3-small'
  })
  await engine.checkAiConnection()
  expect(accounts.requests.at(-1)).toMatchObject({
    url: 'https://api.openai.com/v1/chat/completions',
    authorization: 'Bearer pasted-key'
  })
  expect(await engine.updateSettings({ aiAccess: 'account' })).toMatchObject({ aiAccess: 'account', embedModel: '' })
  expect(await engine.signOutOfAi('openai')).toMatchObject({ aiAccess: 'key', hasKey: true })
})

test('services without sign-in say so', async () => {
  const engine = await space.open()
  await expect(engine.signInToAi('anthropic' as 'openai')).rejects.toThrow('Anthropic does not allow signing in')
  await expect(engine.updateSettings({ aiProvider: 'anthropic', aiAccess: 'account' })).rejects.toThrow('Anthropic does not allow')
  expect(accounts.opened).toEqual([])
})

test('OpenRouter sign-in stores its key and uses it for reading and embeddings', async () => {
  const engine = await space.open()
  expect(await engine.signInToAi('openrouter')).toMatchObject({
    aiProvider: 'openrouter',
    aiAccess: 'account',
    aiAccountName: 'OpenRouter account',
    embedModel: 'openai/text-embedding-3-small',
    hasKey: false
  })
  const asked = accounts.opened[0]
  expect(asked.origin + asked.pathname).toBe('https://openrouter.ai/auth')
  expect(asked.searchParams.get('callback_url')).toMatch(/^http:\/\/localhost:\d+\/auth\/callback$/)
  expect(Object.fromEntries(asked.searchParams)).toMatchObject({ key_label: 'Crumbs', code_challenge_method: 'S256' })
  expect(await settled(engine, await saveNote(engine))).toMatchObject({ ai: 'ready' })
  expect(accounts.countOf('/embeddings')).toBe(1)
  expect(await engine.signOutOfAi('openrouter')).toMatchObject({ aiAccess: 'key', aiAccountName: '', hasKey: false })
})

test('requests at the same time share one refresh and the rotated session survives a restart', async () => {
  accounts.expiresIn = 60
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.expiresIn = 3600
  const release = Promise.withResolvers<void>()
  accounts.beforeRefresh = () => release.promise
  const ids = [await saveNote(engine, 'One'), await saveNote(engine, 'Two')]
  const answer = engine.checkAiConnection()
  await eventually(() => accounts.countOf('/oauth/token') === 2)
  release.resolve()
  for (const id of ids) expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
  await answer
  expect(accounts.countOf('/oauth/token')).toBe(2)
  await engine.close()

  accounts.expireAccessToken()
  const second = await space.open()
  expect(await settled(second, await saveNote(second))).toMatchObject({ ai: 'ready' })
  expect(accounts.countOf('/oauth/token')).toBe(3)
})

test('a refresh that is under way when settings change or the app closes is not lost', async () => {
  accounts.expiresIn = 60
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.expiresIn = 3600
  const release = Promise.withResolvers<void>()
  accounts.beforeRefresh = () => release.promise
  const id = await saveNote(engine)
  await eventually(() => accounts.countOf('/oauth/token') === 2)
  await engine.updateSettings({ aiEnabled: false })
  const closing = engine.close()
  release.resolve()
  await closing

  const second = await space.open()
  await second.updateSettings({ aiEnabled: true })
  expect(await settled(second, id)).toMatchObject({ ai: 'ready' })
  expect(accounts.countOf('/oauth/token')).toBe(2)
})

test('signing out during a refresh revokes the newest token and does not bring the account back', async () => {
  accounts.expiresIn = 60
  const engine = await space.open()
  await engine.signInToAi('openai')
  const release = Promise.withResolvers<void>()
  accounts.beforeRefresh = () => release.promise
  await saveNote(engine)
  await eventually(() => accounts.countOf('/oauth/token') === 2)
  const signingOut = engine.signOutOfAi('openai')
  release.resolve()
  expect(await signingOut).toMatchObject({ aiAccess: 'key', aiAccountName: '' })
  expect(accounts.revoked).toEqual(['refresh-secret-2'])
})

test('an ended session asks to sign in again, and items are read after that', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.endSession()
  const ids = [await saveNote(engine, 'One'), await saveNote(engine, 'Two'), await saveNote(engine, 'Three')]
  for (const id of ids) expect(await settled(engine, id)).toMatchObject({ ai: 'failed', aiError: signInAgain })
  expect(accounts.countOf('/oauth/token')).toBe(2)
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: signInAgain })
  await expect(engine.ask('Anything?')).rejects.toThrow(signInAgain)
  await engine.close()

  const second = await space.open()
  expect(await second.settings()).toMatchObject({ aiAccess: 'account', aiAccountName: 'ana@example.com' })
  await second.signInToAi('openai')
  for (const id of ids) expect(await settled(second, id)).toMatchObject({ ai: 'ready', aiError: '' })
})

test('a refresh that fails for a moment keeps the session', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.expireAccessToken()
  let failures = 0
  accounts.beforeRefresh = async () => (++failures === 1 ? refused(503, 'server_error') : undefined)
  expect(await settled(engine, await saveNote(engine))).toMatchObject({ ai: 'ready' })
  expect(failures).toBe(2)
})

test.each([
  ['before the answer', () => refused(429, 'subscription_sharing_usage_limit_exceeded')],
  [
    'during the answer',
    () =>
      eventStream([
        { type: 'response.created' },
        { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } }
      ])
  ]
])('a usage limit reached %s pauses reading and is tried again later', async (_name, limited) => {
  const works = accounts.respond
  accounts.respond = limited
  const engine = await space.open({}, { limitRetryMs: 80 })
  await engine.signInToAi('openai')
  const ids = [await saveNote(engine, 'One'), await saveNote(engine, 'Two'), await saveNote(engine, 'Three')]
  for (const id of ids) expect(await settled(engine, id)).toMatchObject({ ai: 'failed', aiError: usageLimit })
  accounts.respond = works
  await eventually(async () => (await engine.query({})).items.every((item) => item.ai === 'ready'))
})

test('items stopped by a usage limit are tried again at the next start', async () => {
  const works = accounts.respond
  accounts.respond = () => refused(429, 'subscription_sharing_usage_limit_exceeded')
  const engine = await space.open()
  await engine.signInToAi('openai')
  const id = await saveNote(engine)
  await settled(engine, id)
  await engine.close()
  accounts.respond = works
  expect(await settled(await space.open(), id)).toMatchObject({ ai: 'ready' })
})

test.each([
  ['cut off', [{ type: 'response.output_text.delta', delta: JSON.stringify(goodDescription) }]],
  ['incomplete', [{ type: 'response.output_text.delta', delta: JSON.stringify(goodDescription) }, { type: 'response.incomplete' }]]
])('an answer that is %s is not accepted', async (_name, events) => {
  accounts.respond = () => eventStream(events)
  const engine = await space.open()
  await engine.signInToAi('openai')
  expect(await settled(engine, await saveNote(engine))).toMatchObject({
    ai: 'failed',
    title: 'Draft',
    aiError: 'The AI answer was cut short. Try again.'
  })
})

test('the smallest listed model that reads pictures is used, and replaced when it disappears', async () => {
  accounts.models = [
    { slug: 'gpt-7-astra', visibility: 'list' },
    { slug: 'gpt-7-sol', visibility: 'list' },
    { slug: 'gpt-7-mini', visibility: 'hide' },
    { slug: 'gpt-7-nano', visibility: 'list', input_modalities: ['text'] },
    { slug: 'gpt-7-terra', visibility: 'list', input_modalities: ['text', 'image'] }
  ]
  const engine = await space.open()
  expect(await engine.signInToAi('openai')).toMatchObject({ aiModel: 'gpt-7-terra' })
  accounts.models = [{ slug: 'gpt-8-sol', visibility: 'list' }]
  const works = accounts.respond
  accounts.respond = (body) => (body.model === 'gpt-8-sol' ? works(body) : refused(404, 'model_not_found'))
  expect(await settled(engine, await saveNote(engine))).toMatchObject({ ai: 'ready' })
  expect(await engine.settings()).toMatchObject({ aiModel: 'gpt-8-sol' })
})

test('a ChatGPT account without a usable model is refused', async () => {
  accounts.models = []
  const engine = await space.open()
  await expect(engine.signInToAi('openai')).rejects.toThrow('no model that Crumbs can use')
  expect(await engine.settings()).toMatchObject({ aiProvider: 'not-chosen' })
})

test('a sign-in that can not be opened after an update says so and recovers', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  await engine.close()
  const refusing = {
    encrypt: (plain: string) => new TextEncoder().encode(plain),
    decrypt(): string {
      throw new Error('Keychain refused')
    }
  }
  const locked = await space.open({ secrets: refusing })
  expect(await locked.settings()).toMatchObject({ aiAccess: 'account' })
  const { id } = await locked.save({ kind: 'text', text: 'Draft' })
  expect(await locked.get(id)).toMatchObject({ ai: 'failed', aiError: expect.stringContaining('Sign in again') })
  await locked.close()
  expect(await settled(await space.open(), id)).toMatchObject({ ai: 'ready' })
})

test('a sign-in still works when the models can not be listed', async () => {
  accounts.beforeModels = () => new Response('Not here', { status: 404 })
  const engine = await space.open()
  expect(await engine.signInToAi('openai')).toMatchObject({ aiAccess: 'account', aiModel: 'gpt-6-luna', aiAccountName: 'ana@example.com' })
  expect(await settled(engine, await saveNote(engine))).toMatchObject({ ai: 'ready' })
})

test('a refused sign-in names the step and the reason, and never a secret', async () => {
  const engine = await space.open()
  accounts.beforeModels = () => refused(401, 'subscription_sharing_invalid_user')
  await expect(engine.signInToAi('openai')).rejects.toThrow('(models, 401, subscription_sharing_invalid_user)')
  accounts.beforeModels = () => refused(403, 'subscription_sharing_user_not_eligible')
  await expect(engine.signInToAi('openai')).rejects.toThrow('can not be used in other apps')
  accounts.beforeToken = () => refused(400, 'invalid_client')
  await expect(engine.signInToAi('openai')).rejects.toThrow('(code, 400, invalid_client)')
})

test('a refused code is followed by one more round with the same registration', async () => {
  const engine = await space.open()
  let refusals = 1
  accounts.beforeToken = () => (refusals-- > 0 ? refused(400, 'invalid_grant') : undefined)
  expect(await engine.signInToAi('openai')).toMatchObject({ aiAccountName: 'ana@example.com' })
  const asked = accounts.opened.map(({ searchParams }) => [searchParams.get('client_id'), searchParams.get('agent_name_hint'), searchParams.has('ext_agent_host_id')])
  expect(asked).toEqual([['dynamic_agent_client', 'Crumbs', true], ['oaiapp_1', null, false]])
  const [first, second] = accounts.opened.map(({ searchParams }) => ['state', 'nonce', 'code_challenge'].map((name) => searchParams.get(name)))
  for (const [index, value] of first.entries()) expect(second[index]).not.toBe(value)
})

test.each([
  ['refuses the second code too', () => accounts.approve],
  ['only lets them cancel', () => accounts.deny]
])('an account without a paid plan is told so when ChatGPT %s, and another one can sign in', async (_, secondAnswer) => {
  const engine = await space.open()
  accounts.beforeToken = () => refused(400, 'invalid_grant')
  accounts.browser = (url) => (accounts.opened.length === 1 ? accounts.approve(url) : secondAnswer().call(accounts, url))
  await expect(engine.signInToAi('openai')).rejects.toThrow('That takes a ChatGPT Go, Plus, Pro or Business plan')
  expect(accounts.opened).toHaveLength(2)
  accounts.beforeToken = () => undefined
  accounts.browser = (url) => accounts.approve(url)
  accounts.subject = 'user-2'
  accounts.email = 'paid@example.com'
  expect(await engine.signInToAi('openai')).toMatchObject({ aiAccountName: 'paid@example.com' })
  expect(accounts.opened[2].searchParams.get('client_id')).toBe('dynamic_agent_client')
})

test('a registration that stopped working is replaced on the next try', async () => {
  const engine = await space.open()
  await engine.signInToAi('openai')
  accounts.beforeToken = () => refused(400, 'invalid_client')
  await expect(engine.signInToAi('openai')).rejects.toThrow('invalid_client')
  accounts.beforeToken = () => undefined
  await engine.signInToAi('openai')
  expect(accounts.opened.map((url) => url.searchParams.get('client_id'))).toEqual(['dynamic_agent_client', 'oaiapp_1', 'dynamic_agent_client'])
})

test('a sign-in that can not be renewed works until it ends', async () => {
  accounts.extraTokenFields = { refresh_token: undefined }
  const engine = await space.open()
  await engine.signInToAi('openai')
  expect(await settled(engine, await saveNote(engine))).toMatchObject({ ai: 'ready' })
  accounts.expireAccessToken()
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: signInAgain })
})

test('a sign-in is renewed by itself, and not before ChatGPT allows it', async () => {
  accounts.expiresIn = 60
  accounts.extraTokenFields = { earliest_refresh_at: Math.floor(Date.now() / 1000) + 3600 }
  const engine = await space.open({}, { keepSignInMs: 10 })
  await engine.signInToAi('openai')
  const renewals = () => accounts.requests.filter(({ body }) => body.includes('grant_type=refresh_token')).length
  await new Promise((done) => setTimeout(done, 80))
  expect(renewals()).toBe(0)
  accounts.extraTokenFields = { earliest_refresh_at: new Date(Date.now() - 1000).toISOString() }
  await engine.signInToAi('openai')
  await eventually(() => renewals() > 0)
})
