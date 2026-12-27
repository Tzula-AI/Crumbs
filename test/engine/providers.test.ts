import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { providerPresets } from '@shared/providers'
import type { SettingsPatch } from '@shared/types'
import {
  eventually,
  exampleAi,
  fakeAi,
  fakePng,
  goodDescription,
  otherAi,
  settled,
  testSpace,
  titles,
  type TestSpace
} from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const refusal = (status: number, error: Record<string, unknown>, headers?: Record<string, string>) =>
  Response.json({ error }, { status, headers })
const askedForWords = (content: unknown) => typeof content === 'string' && content.includes('search')
const localAi = { aiProvider: 'other', aiBaseUrl: 'http://localhost:11434/v1', aiModel: 'llama', embedModel: '' } as const

test('nothing is chosen or sent at first', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  expect(await engine.settings()).toMatchObject({
    aiProvider: 'not-chosen',
    hasPrivateAi: false,
    aiBaseUrl: '',
    aiModel: '',
    embedModel: '',
    hasKey: false
  })
  expect(await engine.save({ kind: 'text', text: 'Hello' })).toMatchObject({ ai: 'off' })
  await engine.query({ text: 'hello' })
  await expect(engine.updateSettings({ aiKey: 'lost-key' })).rejects.toThrow('Choose an AI service first.')
  await expect(engine.updateSettings({ aiProvider: 'private' })).rejects.toThrow('private setup')
  await expect(engine.updateSettings({ aiProvider: 'toString' as 'openai' })).rejects.toThrow()
  expect(ai.requests).toEqual([])
})

test('a private setup is used until something else is chosen, and its key is never shown or stored', async () => {
  const privateAi = { ...exampleAi, key: 'very-private-key' }
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch, privateAi })
  const expected = { aiProvider: 'private', hasPrivateAi: true, aiBaseUrl: exampleAi.baseUrl, aiModel: 'test-model', hasKey: true }
  expect(await engine.settings()).toMatchObject(expected)
  await settled(engine, (await engine.save({ kind: 'text', text: 'One' })).id)
  expect(ai.requests[0]).toMatchObject({ authorization: 'Bearer very-private-key' })

  expect(await engine.updateSettings({ aiProvider: 'openai' })).toMatchObject({ hasPrivateAi: true, hasKey: false })
  const sentBefore = ai.requests.length
  expect(await engine.save({ kind: 'text', text: 'Two' })).toMatchObject({ ai: 'off' })
  expect(ai.requests).toHaveLength(sentBefore)
  const back = await engine.updateSettings({ aiProvider: 'private' })
  expect(back).toMatchObject(expected)
  expect(JSON.stringify(back)).not.toContain('very-private-key')
  await expect(engine.updateSettings({ aiBaseUrl: 'https://elsewhere.example/v1' })).rejects.toThrow('address')
  await engine.updateSettings({ theme: 'dark' })
  await engine.close()
  expect(readFileSync(join(space.dir, 'crumbs.db')).includes('very-private-key')).toBe(false)

  const without = await space.open()
  expect(await without.settings()).toMatchObject({ aiProvider: 'not-chosen', hasPrivateAi: false, aiBaseUrl: '', hasKey: false })
})

test.each(['anthropic', 'openai', 'openrouter'] as const)('choosing %s fills in its address and models', async (name) => {
  const engine = await space.open()
  const { baseUrl, model, embedModel } = providerPresets[name]
  const chosen = { aiProvider: name, aiBaseUrl: baseUrl, aiModel: model, embedModel }
  expect(await engine.updateSettings({ aiProvider: name })).toMatchObject(chosen)
  expect(await engine.updateSettings({ aiModel: 'another-model' })).toMatchObject({ ...chosen, aiModel: 'another-model' })
  await expect(engine.updateSettings({ aiBaseUrl: 'https://elsewhere.example/v1' })).rejects.toThrow('address')
  await engine.close()
  const reopened = await space.open()
  expect(await reopened.settings()).toMatchObject({ ...chosen, aiModel: 'another-model' })
  await reopened.updateSettings({ ...otherAi })
  expect(await reopened.updateSettings({ aiProvider: name })).toMatchObject(chosen)
})

test('Anthropic can not be given an embedding model', async () => {
  const engine = await space.open()
  await expect(engine.updateSettings({ aiProvider: 'anthropic', embedModel: 'embed' })).rejects.toThrow('embedding')
})

test('another service needs an address and a model, and remembers them', async () => {
  const engine = await space.open()
  await expect(engine.updateSettings({ aiProvider: 'other' })).rejects.toThrow('address')
  await expect(engine.updateSettings({ aiProvider: 'other', aiBaseUrl: 'https://new.example/v1' })).rejects.toThrow('model')
  await expect(engine.updateSettings({ ...otherAi, aiModel: ' ' })).rejects.toThrow('model')
  expect(await engine.updateSettings({ ...otherAi, embedModel: '' })).toMatchObject({ embedModel: '' })
  await engine.updateSettings({ aiProvider: 'openai' })
  expect(await engine.updateSettings({ aiProvider: 'other' })).toMatchObject({ ...otherAi, embedModel: '' })
})

test('each service only ever receives its own key', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  const keyByHost: Record<string, string> = {
    'api.openai.com': 'openai-key',
    'api.anthropic.com': 'anthropic-key',
    'openrouter.ai': 'openrouter-key',
    'new.example': 'other-key'
  }
  expect(await engine.updateSettings({ aiProvider: 'openai', aiKey: 'openai-key' })).toMatchObject({ hasKey: true })
  await engine.save({ kind: 'text', text: 'First' })
  expect(await engine.updateSettings({ aiProvider: 'anthropic' })).toMatchObject({ hasKey: false })
  await engine.query({ text: 'first' })
  await engine.updateSettings({ aiKey: 'anthropic-key' })
  await engine.save({ kind: 'text', text: 'Second' })
  await engine.updateSettings({ aiProvider: 'openrouter', aiKey: 'openrouter-key' })
  await engine.checkAiConnection()
  await engine.updateSettings({ ...otherAi, aiKey: 'other-key' })
  await engine.checkAiConnection()
  await engine.updateSettings({ aiProvider: 'anthropic' })
  await engine.checkAiConnection()
  expect(await engine.updateSettings({ aiProvider: 'openai' })).toMatchObject({ hasKey: true })
  await engine.checkAiConnection()

  for (const { url, authorization } of ai.requests) {
    expect(authorization).toBe(`Bearer ${keyByHost[new URL(url).hostname]}`)
  }
  expect(new Set(ai.requests.map(({ url }) => new URL(url).hostname)).size).toBe(4)
})

test.each([
  ['the same server', 'https://new.example/v2', true],
  ['another server', 'https://evil.example/v1', false],
  ['another port', 'https://new.example:8443/v1', false],
  ['an unencrypted address', 'http://new.example/v1', false]
])('the key is kept only for the same origin: %s', async (_name, aiBaseUrl, hasKey) => {
  const engine = await space.open()
  await engine.updateSettings({ ...otherAi, aiKey: 'other-key' })
  await engine.updateSettings({ aiProvider: 'openai' })
  expect(await engine.updateSettings({ aiProvider: 'other', aiBaseUrl })).toMatchObject({ hasKey })
  await engine.updateSettings({ aiBaseUrl: otherAi.aiBaseUrl })
  expect(await engine.settings()).toMatchObject({ hasKey })
})

test.each(['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1'])('%s works without a key', async (aiBaseUrl) => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  expect(await engine.updateSettings({ ...localAi, aiBaseUrl })).toMatchObject({ hasKey: false })
  const { id } = await engine.save({ kind: 'text', text: 'Local' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
  expect(ai.requests[0]).toMatchObject({ url: `${aiBaseUrl}/chat/completions`, authorization: null })
})

test.each(['http://localhost.evil.example/v1', 'https://new.example/v1'])('%s needs a key', async (aiBaseUrl) => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ ...localAi, aiBaseUrl })
  expect(await engine.save({ kind: 'text', text: 'Remote' })).toMatchObject({ ai: 'off' })
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: 'Add a key first.' })
  expect(ai.requests).toEqual([])
})

test('OpenAI gets the newer limit field and others the older one', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ aiProvider: 'openai', aiKey: 'key' })
  await settled(engine, (await engine.save({ kind: 'text', text: 'One' })).id)
  expect(ai.requests[0].body).toHaveProperty('max_completion_tokens')
  expect(ai.requests[0].body).not.toHaveProperty('max_tokens')
  const sentBefore = ai.requests.length
  await engine.updateSettings({ aiProvider: 'anthropic', aiKey: 'key' })
  await settled(engine, (await engine.save({ kind: 'text', text: 'Two' })).id)
  expect(ai.requests[sentBefore].url).toBe('https://api.anthropic.com/v1/chat/completions')
  expect(ai.requests[sentBefore].body).toHaveProperty('max_tokens')
  expect(ai.requests[sentBefore].body).not.toHaveProperty('max_completion_tokens')
  expect(ai.requests[sentBefore].body).not.toHaveProperty('reasoning_effort')
})

test('a model that refuses a field is asked again without it, once', async () => {
  const inner = fakeAi()
  let refused = 0
  const engine = await space.open({
    async fetch(url, init) {
      const body = JSON.parse(String(init?.body))
      const param = ['max_tokens', 'reasoning_effort'].find((name) => name in body)
      if (!param) return inner.fetch(url, init)
      refused++
      const hint = param === 'max_tokens' ? " Use 'max_completion_tokens' instead." : ''
      return refusal(400, { message: `Unsupported parameter: '${param}' is not supported with this model.${hint}`, param })
    }
  })
  await engine.updateSettings({ ...localAi })
  for (const text of ['One', 'Two']) {
    expect(await settled(engine, (await engine.save({ kind: 'text', text })).id)).toMatchObject({ ai: 'ready' })
  }
  expect(refused).toBe(1)
  await engine.updateSettings({ aiProvider: 'openai', aiKey: 'key', aiModel: 'gpt-4o' })
  expect(await settled(engine, (await engine.save({ kind: 'text', text: 'Three' })).id)).toMatchObject({ ai: 'ready' })
  expect(refused).toBe(2)
})

const noCredit = 'The AI account has no credit left or reached its limit.'
const unknownModel = 'The model "test-model" was not found. You can change it in Settings.'
test.each([
  ['a wrong key', 401, { message: 'Incorrect API key provided: abc' }, 'The key was not accepted.'],
  ['a key without permission', 403, { type: 'permission_error', message: 'No.' }, 'The key is not allowed to use this model.'],
  ['Anthropic without credit', 400, { message: 'Your credit balance is too low to access the Anthropic API.' }, noCredit],
  ['OpenAI without credit', 429, { code: 'credit_balance_exhausted', type: 'insufficient_quota', message: 'x' }, noCredit],
  ['an OpenAI spending limit', 429, { code: 'project_spend_limit_exceeded', message: 'x' }, noCredit],
  ['OpenRouter without credit', 402, { code: 402, message: 'Insufficient credits' }, noCredit],
  ['an unknown model', 404, { code: 'model_not_found', message: 'The model does not exist' }, unknownModel],
  ['an OpenRouter unknown model', 400, { message: 'test-model is not a valid model ID' }, unknownModel],
  ['a wrong address', 404, { message: 'Not found' }, 'No AI service was found at this address. Check it in Settings.']
])('%s is named plainly and not tried again', async (_name, status, error, message) => {
  const ai = fakeAi(() => refusal(status, error))
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ ...otherAi, aiKey: 'key' })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'failed', aiError: message })
  expect(ai.chats).toHaveLength(1)
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: message })
})

test('a redirect never carries the request to another address', async () => {
  const modes: (string | undefined)[] = []
  const engine = await space.open({
    async fetch(_url, init) {
      modes.push(init?.redirect)
      return new Response(null, { status: 307, headers: { location: 'https://evil.example/' } })
    }
  })
  await engine.updateSettings({ ...otherAi, aiKey: 'key' })
  expect(await engine.checkAiConnection()).toMatchObject({ ok: false, error: expect.stringContaining('address') })
  expect(modes).toEqual(['manual'])
})

test('the connection check reads a picture and only asks for embeddings where they are used', async () => {
  const ai = fakeAi(() => 'Red.')
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ aiProvider: 'anthropic', aiKey: 'key' })
  expect(await engine.checkAiConnection()).toEqual({ ok: true })
  expect(JSON.stringify(ai.chats[0].content)).toContain('data:image/png;base64,')
  expect(ai.embedded).toHaveLength(0)
  await engine.updateSettings({ aiProvider: 'openai', aiKey: 'key' })
  expect(await engine.checkAiConnection()).toEqual({ ok: true })
  expect(ai.embedded).toHaveLength(1)
})

test.each([
  ['refuses pictures', () => refusal(404, { message: 'No endpoints found that support image input' })],
  ['ignores pictures', () => 'I can not see a picture.']
])('the connection check names a model that %s', async (_name, answer) => {
  const engine = await space.open({ fetch: fakeAi(answer).fetch })
  await engine.updateSettings({ ...otherAi, aiKey: 'key' })
  expect(await engine.checkAiConnection()).toEqual({
    ok: false,
    error: 'The model "test-model" can not read pictures. You can change it in Settings.'
  })
})

test('the connection check names a wrong embedding model', async () => {
  const ai = fakeAi(() => 'red')
  const engine = await space.open({
    fetch: async (url, init) =>
      String(url).endsWith('/embeddings') ? refusal(404, { code: 'model_not_found' }) : ai.fetch(url, init)
  })
  await engine.updateSettings({ ...otherAi, embedModel: 'typo', aiKey: 'key' })
  expect(await engine.checkAiConnection()).toEqual({
    ok: false,
    error: 'The model "typo" was not found. You can change it in Settings.'
  })
})

async function withoutEmbeddings(words: () => unknown) {
  const ai = fakeAi((content) => {
    if (askedForWords(content)) return words()
    const isDesk = JSON.stringify(content).includes('Bureau')
    return isDesk
      ? { ...goodDescription, title: 'Walnut bureau', summary: 'A wooden table.', tags: ['furniture', 'walnut'] }
      : { ...goodDescription, title: 'Harbour', summary: 'Boats at dawn.', tags: ['sea', 'walnut'] }
  })
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ aiProvider: 'anthropic', aiKey: 'key' })
  for (const text of ['Bureau', 'Boats']) await settled(engine, (await engine.save({ kind: 'text', text })).id)
  return { ai, engine }
}

test('without embeddings, related words find things below direct matches, and are asked for once', async () => {
  let asked = 0
  const { ai, engine } = await withoutEmbeddings(() => {
    asked++
    return { words: ['furniture', 'sea" OR "x', '', 7] }
  })
  expect(await titles(engine.query({ text: 'somewhere to write letters' }))).toContain('Walnut bureau')
  await engine.query({ text: 'Somewhere to write letters' })
  expect(asked).toBe(1)
  expect(await titles(engine.query({ text: 'harbour' }))).toEqual(['Harbour', 'Walnut bureau'])
  expect(await titles(engine.query({ text: 'harbour', tag: 'furniture' }))).toEqual(['Walnut bureau'])
  const [desk] = (await engine.query({ text: 'bureau' })).items
  expect((await engine.similar(desk.id)).map((item) => item.title)).toEqual(['Harbour'])
  expect(ai.embedded).toEqual([])
})

test.each([
  ['fail', () => new Response('', { status: 500 })],
  ['make no sense', () => 'no JSON'],
  ['never arrive', () => new Promise(() => {})]
])('word results still come back when related words %s', async (_name, words) => {
  const { engine } = await withoutEmbeddings(words)
  const started = performance.now()
  expect(await titles(engine.query({ text: 'harbour' }))).toEqual(['Harbour'])
  expect(performance.now() - started).toBeLessThan(1900)
})

test('without embeddings, similar items share words in their tags, closest first', async () => {
  const engine = await space.open()
  const save = async (text: string, tags: string[]) => {
    const { id } = await engine.save({ kind: 'text', text })
    await engine.update(id, { tags })
    return id
  }
  const guitar = await save('Guitar', ['vintage', 'warm tones', 'chrome hardware', 'music gear', 'close-up'])
  await save('Camera', ['vintage camera', 'chrome', 'warm tones', 'leather'])
  await save('Amplifier', ['music gear'])
  await save('Berries', ['fruit', 'red', 'market'])
  expect((await engine.similar(guitar)).map((item) => item.title)).toEqual(['Camera', 'Amplifier'])
})

test('a search with no related match does not fall back to stray words', async () => {
  const { engine } = await withoutEmbeddings(() => ({ words: ['invoice'] }))
  expect((await engine.query({ text: 'harbour tax' })).total).toBe(0)
})

test('moving to a service with embeddings fills them in without reading items again', async () => {
  const { ai, engine } = await withoutEmbeddings(() => ({ words: [] }))
  const chatsBefore = ai.chats.length
  await engine.updateSettings({ aiProvider: 'openai', aiKey: 'key' })
  await eventually(() => ai.embedded.length === 2)
  expect(ai.chats).toHaveLength(chatsBefore)
})

test('a picture is read without embeddings', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  await engine.updateSettings({ aiProvider: 'anthropic', aiKey: 'key' })
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', title: 'Quiet corner' })
  expect(ai.requests).toHaveLength(1)
})

test('settings from before services could be chosen keep their server and key', async () => {
  const first = await space.open()
  await first.updateSettings({ ...otherAi, aiKey: 'old-key' } satisfies SettingsPatch)
  await first.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`
    UPDATE settings SET name = 'aiKey' WHERE name = 'aiKey:other';
    UPDATE settings SET value = '{"aiEnabled":true,"aiBaseUrl":"https://old.example/v1","aiModel":"old-model","embedModel":"embed","theme":"dark"}'
      WHERE name = 'preferences';
    PRAGMA user_version = 2;
  `)
  db.close()
  const reopened = await space.open()
  expect(await reopened.settings()).toMatchObject({
    aiProvider: 'other',
    aiBaseUrl: 'https://old.example/v1',
    aiModel: 'old-model',
    embedModel: 'embed',
    hasKey: true,
    theme: 'dark'
  })
})
