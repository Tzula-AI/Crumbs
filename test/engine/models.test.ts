import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { otherAi, testSpace, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

interface Asked { url: string; authorization: string | null }

function server(answers: Record<string, () => Response>) {
  const asked: Asked[] = []
  const fetcher = (async (url: string | URL | Request, options?: RequestInit) => {
    asked.push({ url: String(url), authorization: new Headers(options?.headers).get('authorization') })
    return (answers[String(url)] ?? (() => new Response('Not found', { status: 404 })))()
  }) as typeof fetch
  return { asked, fetcher }
}
const listing = (...models: (string | Record<string, unknown>)[]) => () => Response.json({ data: models.map((model) => (typeof model === 'string' ? { id: model } : model)) })

test('models are sorted by what they can do, and a small new one that sees pictures is suggested', async () => {
  const { asked, fetcher } = server({
    'https://ai.example/v1/models': listing(
      'z/claude-haiku-4-5-20251001', 'z/claude-haiku-5-5', 'z/claude-opus-5-6', 'text-embedding-3-small', 'whisper-1', 'gpt-image-2',
      { id: 'words-only', architecture: { input_modalities: ['text'] } }, { id: 'vectors', kind: 'embedding' }, { id: 'switched-off', enabled: false }
    )
  })
  const engine = await space.open({ fetch: fetcher })
  expect(await engine.findModels({ address: ' https://ai.example/v1/ ', key: ' new-key ' })).toEqual({
    address: 'https://ai.example/v1',
    models: ['z/claude-haiku-4-5-20251001', 'z/claude-haiku-5-5', 'z/claude-opus-5-6'],
    searchModels: ['text-embedding-3-small', 'vectors'],
    suggested: 'z/claude-haiku-5-5'
  })
  expect(asked).toEqual([{ url: 'https://ai.example/v1/models', authorization: 'Bearer new-key' }])
})

test('an address without its version is completed', async () => {
  const { fetcher } = server({ 'http://localhost:11434/v1/models': listing('llava') })
  const engine = await space.open({ fetch: fetcher })
  expect(await engine.findModels({ address: 'http://localhost:11434', key: '' })).toMatchObject({ address: 'http://localhost:11434/v1', models: ['llava'], suggested: 'llava' })
})

test('nothing is suggested when no model is known to suit', async () => {
  const { fetcher } = server({ 'https://ai.example/v1/models': listing('one', 'two') })
  const engine = await space.open({ fetch: fetcher })
  expect(await engine.findModels({ address: 'https://ai.example/v1', key: 'key' })).toMatchObject({ models: ['one', 'two'], suggested: '' })
})

test('a refused key is said, and a server without a list is not a failure', async () => {
  const { fetcher } = server({ 'https://locked.example/v1/models': () => new Response('{}', { status: 401 }) })
  const engine = await space.open({ fetch: fetcher })
  await expect(engine.findModels({ address: 'https://locked.example/v1', key: 'wrong' })).rejects.toThrow('not accepted')
  await expect(engine.findModels({ address: 'https://locked.example/v1', key: '' })).rejects.toThrow('needs a key')
  await expect(engine.findModels({ address: 'nowhere', key: '' })).rejects.toThrow('web address')
  expect(await engine.findModels({ address: 'https://plain.example/v1', key: 'key' })).toEqual({ address: 'https://plain.example/v1', models: [], searchModels: [], suggested: '' })
})

test('the saved key only goes to the saved server', async () => {
  const { asked, fetcher } = server({ 'https://new.example/v1/models': listing('test-model'), 'https://elsewhere.example/v1/models': listing('other') })
  const engine = await space.open({ fetch: fetcher })
  await engine.updateSettings({ ...otherAi, aiKey: 'saved-key' })
  await engine.findModels()
  await engine.findModels({ address: 'https://elsewhere.example/v1', key: '' })
  expect(asked.filter(({ url }) => url.endsWith('/models'))).toEqual([
    { url: 'https://new.example/v1/models', authorization: 'Bearer saved-key' },
    { url: 'https://elsewhere.example/v1/models', authorization: null }
  ])
})
