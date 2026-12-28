import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Item, SaveInput } from '@shared/types'
import type { Engine } from '../../src/main/engine/contract'
import { FakeAccounts } from './fake-accounts'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, goodDescription, settled, testSpace, titles, type FakeAi, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const publicDns = { network: { lookup: async () => ['93.184.216.34'] } }
const everythingSent = (ai: FakeAi) => JSON.stringify(ai.requests)

async function untilQueuesReach(engine: Engine, oldestId: string): Promise<void> {
  for (let round = 0; round < 2; round++) {
    await engine.retryAi(oldestId)
    await settled(engine, oldestId)
  }
}

test('no kind of private item is ever sent anywhere, whatever is asked', async () => {
  const ai = fakeAi((content) => (String(content).includes('question') ? { answer: 'Nothing.', ids: [] } : goodDescription))
  const visited: string[] = []
  const engine = await space.open(
    {
      privateAi: exampleAi,
      fetch: (url, init) => {
        if (init?.method === 'POST') return ai.fetch(url, init)
        visited.push(String(url))
        return Promise.resolve(new Response('', { status: 404 }))
      }
    },
    publicDns
  )
  const oldest = await engine.save({ kind: 'url', url: 'https://open.example/' })
  const picture = fakePng(10, 10)
  const component = { name: 'hush', html: 'hush', css: 'hush', fonts: [], spacing: [], svg: '' }
  const inputs: SaveInput[] = [
    { kind: 'image', bytes: picture },
    { kind: 'component', bytes: picture, component },
    { kind: 'video', bytes: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]), mime: '', poster: picture, durationMs: 1, width: 1, height: 1 },
    { kind: 'sound', bytes: Uint8Array.from([0x49, 0x44, 0x33]), mime: '', durationMs: 1, waveform: [] },
    { kind: 'colour', colors: ['#ff0000'] },
    { kind: 'file', bytes: picture, name: 'hush.zip', mime: '' },
    { kind: 'url', url: 'https://hush.example/page' },
    { kind: 'text', text: 'hush' },
    { kind: 'text', text: 'https://hush.example/typed' },
    { kind: 'music', title: 'hush', artist: 'hush', url: 'https://hush.example/song', artworkUrl: 'https://hush.example/art.png' }
  ]
  const saved: Item[] = []
  for (const input of inputs) saved.push(await engine.save({ ...input, note: 'hush', isPrivate: true }))
  for (const item of saved) {
    expect(item).toMatchObject({ isPrivate: true, ai: 'off' })
    await expect(engine.retryAi(item.id)).rejects.toThrow('private')
    await engine.update(item.id, { title: `hush ${item.type}`, tags: ['hush'] })
  }
  await untilQueuesReach(engine, oldest.id)

  await engine.ask('Any question about yesterday?')
  await engine.similar(saved[0].id)
  await engine.styleSuggestion()
  await engine.updateSettings({ aiEnabled: false })
  await engine.updateSettings({ aiEnabled: true })
  await engine.moveToBin(saved.map(({ id }) => id))
  await engine.restoreFromBin(saved.map(({ id }) => id))
  await untilQueuesReach(engine, oldest.id)
  expect(new Set(visited)).toEqual(new Set(['https://open.example/']))
  expect(ai.chats.length).toBeGreaterThan(1)
  expect(everythingSent(ai)).not.toContain('hush')
  expect(everythingSent(ai)).not.toContain('data:image')
  expect((await fullAnswer(engine, { text: 'hush' })).total).toBe(inputs.length)
  await engine.close()

  const reopened = await space.open(
    { privateAi: exampleAi, fetch: (url, init) => (init?.method === 'POST' ? ai.fetch(url, init) : Promise.reject(new Error('offline'))) },
    publicDns
  )
  await untilQueuesReach(reopened, oldest.id)
  expect(everythingSent(ai)).not.toContain('data:image')
  expect(everythingSent(ai).match(/hush/g)).toHaveLength(1)
})

test('an item made private while it waits in the queue is never sent', async () => {
  const gate = Promise.withResolvers<void>()
  const ai = fakeAi(async () => {
    await gate.promise
    return goodDescription
  })
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const oldest = await engine.save({ kind: 'text', text: 'One' })
  await engine.save({ kind: 'text', text: 'Two' })
  await eventually(() => ai.chats.length === 2)
  const secret = await engine.save({ kind: 'text', text: 'Secret plan' })
  expect(secret.ai).toBe('pending')
  await engine.update(secret.id, { isPrivate: true })
  gate.resolve()
  await settled(engine, oldest.id)
  await untilQueuesReach(engine, oldest.id)
  expect(everythingSent(ai)).not.toContain('Secret plan')
  expect(await engine.get(secret.id)).toMatchObject({ ai: 'off', aiSummary: '' })
})

test('an item made private while it is read is stopped, not sent again, and forgets the answer', async () => {
  const ai = fakeAi()
  const signals: AbortSignal[] = []
  const engine = await space.open(
    {
      privateAi: exampleAi,
      fetch: async (url, init) => {
        if (!String(init?.body).includes('Draft')) return ai.fetch(url, init)
        const signal = init!.signal!
        signals.push(signal)
        if (signals.length === 1) return Response.json({ error: {} }, { status: 503 })
        const { promise, reject } = Promise.withResolvers<Response>()
        signal.addEventListener('abort', () => reject(new Error('stopped')))
        return promise
      }
    },
    { aiBackoffMs: [5, 5, 5, 5] }
  )
  const oldest = await engine.save({ kind: 'text', text: 'Open' })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await eventually(() => signals.length === 2)
  await engine.update(id, { isPrivate: true })
  expect(signals[1].aborted).toBe(true)
  await untilQueuesReach(engine, oldest.id)
  expect(signals).toHaveLength(2)
  expect(await engine.get(id)).toMatchObject({ ai: 'off', aiError: '', aiSummary: '' })
})

test('a page being read when its link becomes private is dropped and its picture is not asked for', async () => {
  const page = Promise.withResolvers<Response>()
  const asked: string[] = []
  const engine = await space.open(
    {
      fetch: async (url) => {
        asked.push(String(url))
        return page.promise
      }
    },
    publicDns
  )
  const { id } = await engine.save({ kind: 'url', url: 'https://example.com/a' })
  await eventually(() => asked.length === 1)
  await engine.update(id, { isPrivate: true })
  page.resolve(new Response('<title>Told</title><meta property="og:image" content="/p.png">', { headers: { 'content-type': 'text/html' } }))
  await engine.close()
  expect(asked).toEqual(['https://example.com/a'])
  expect(await (await space.open()).get(id)).toMatchObject({ title: 'example.com', readableText: '' })
})

test('an item that is no longer private is read, and its page fetched', async () => {
  const ai = fakeAi()
  const engine = await space.open(
    {
      privateAi: exampleAi,
      fetch: async (url, init) =>
        init?.method === 'POST'
          ? ai.fetch(url, init)
          : new Response('<title>A chair</title>', { headers: { 'content-type': 'text/html' } })
    },
    publicDns
  )
  const { id } = await engine.save({ kind: 'url', url: 'https://example.com/a', isPrivate: true })
  expect(await engine.get(id)).toMatchObject({ title: 'example.com', ai: 'off' })
  expect(await engine.update(id, { isPrivate: false })).toMatchObject({ isPrivate: false, ai: 'pending' })
  expect(await settled(engine, id)).toMatchObject({ title: 'A chair', ai: 'ready' })
})

test('a described item that becomes private stays described here, and nothing about it is sent again', async () => {
  const ai = fakeAi((content) => {
    if (!String(content).includes('question')) return { ...goodDescription, title: 'Custody letter' }
    const { items } = JSON.parse(String(content)) as { items: { id: string; note?: string }[] }
    return { answer: 'Nothing.', ids: [(items.find(({ note }) => note === 'desk') ?? items[0]).id] }
  })
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const oldest = await engine.save({ kind: 'text', text: 'Open' })
  await settled(engine, oldest.id)
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(10, 10), note: 'desk' })
  await settled(engine, id)
  const asked = await engine.ask('Which letter did I save?')
  expect(asked.items.map((item) => item.id)).toEqual([id])

  expect(await engine.update(id, { isPrivate: true, note: 'desk and hush' })).toMatchObject({ ai: 'ready', aiSummary: goodDescription.summary })
  const sentBefore = ai.requests.length
  await engine.update(oldest.id, { title: 'Something else' })
  expect((await engine.ask('Which letter did I save yesterday?')).items.map((item) => item.id)).toEqual([oldest.id])
  await engine.updateSettings({ aiEnabled: false })
  await engine.updateSettings({ aiEnabled: true })
  await untilQueuesReach(engine, oldest.id)
  const sentAfter = ai.requests.slice(sentBefore)
  expect(sentAfter.length).toBeGreaterThan(2)
  expect(JSON.stringify(sentAfter)).not.toMatch(/Custody|hush|data:image/)
  expect(await titles(engine.query({ text: 'hush' }))).toEqual(['Custody letter'])
})

test('the embedding a service made of an item is deleted when it becomes private, and made again when it is shared', async () => {
  const ai = fakeAi()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'An office desk' })
  const other = await engine.save({ kind: 'text', text: 'A workspace' })
  for (const item of [id, other.id]) await settled(engine, item)
  const stored = () => {
    const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
    const rows = db.prepare('SELECT items.id FROM embeddings JOIN items ON seq = item_seq').all() as { id: string }[]
    db.close()
    return rows.map((row) => row.id)
  }
  expect(stored()).toContain(id)
  await engine.update(id, { isPrivate: true })
  expect(stored()).toEqual([other.id])
  const embedded = ai.embedded.length
  await engine.update(id, { isPrivate: false })
  await eventually(() => stored().includes(id))
  expect(ai.embedded).toHaveLength(embedded + 1)
})

test('a ChatGPT request waiting for a new token is not sent once its item is private', async () => {
  const accounts = new FakeAccounts()
  const engine: Engine = await space.open({ fetch: accounts.fetch, openInBrowser: accounts.openInBrowser })
  await engine.signInToAi('openai')
  accounts.expireAccessToken()
  const refresh = Promise.withResolvers<void>()
  accounts.beforeRefresh = () => refresh.promise
  const oldest = await engine.save({ kind: 'text', text: 'Open' })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await eventually(() => accounts.countOf('/oauth/token') === 2 && accounts.countOf('/responses') === 2)
  const sentBefore = accounts.requests.length
  await engine.update(id, { isPrivate: true })
  refresh.resolve()
  await settled(engine, oldest.id)
  await untilQueuesReach(engine, oldest.id)
  expect(JSON.stringify(accounts.requests.slice(sentBefore))).not.toContain('Draft')
  expect(await engine.get(id)).toMatchObject({ ai: 'off' })
})
