import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { eventually, fakeAi, fakePng, goodDescription, settled, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('MAGPIE_AI_KEY', 'test-key')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

test('a picture is sent with its note, described, and found by meaning', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  const item = await engine.save({ kind: 'image', bytes: fakePng(40, 30), note: 'for the studio' })
  expect(item.ai).toBe('pending')
  expect(await settled(engine, item.id)).toMatchObject({
    ai: 'ready',
    title: 'Quiet corner',
    tags: ['interior', 'calm', 'workspace'],
    readableText: 'HELLO',
    note: 'for the studio'
  })
  expect(JSON.stringify(ai.chats[0].content)).toContain('data:image/png;base64,')
  expect(JSON.stringify(ai.chats[0].content)).toContain('for the studio')
  expect(ai.chats[0].system).toMatch(/untrusted/i)
  expect(await titles(engine.query({ text: 'somewhere to work' }))).toEqual(['Quiet corner'])
  expect(await titles(engine.query({ text: 'ocean' }))).toEqual([])
})

test('work left unfinished when the app closes is finished after a restart', async () => {
  let started = 0
  const stuck: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      started++
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })
  const first = await space.open({ fetch: stuck })
  const saved = []
  for (const text of ['one', 'two', 'three']) saved.push(await first.save({ kind: 'text', text }))
  await eventually(() => started === 2)
  await first.close()

  const second = await space.open({ fetch: fakeAi().fetch })
  for (const { id } of saved) expect(await settled(second, id)).toMatchObject({ ai: 'ready', aiError: '' })
})

test('a title and tags edited while the AI is reading are kept', async () => {
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  const ai = fakeAi(async () => {
    await waiting
    return goodDescription
  })
  const engine = await space.open({ fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await eventually(() => ai.chats.length === 1)
  await engine.update(id, { title: 'My words', tags: ['Mine'] })
  release()
  const kept = { ai: 'ready', title: 'My words', tags: ['mine'], aiSummary: goodDescription.summary }
  expect(await settled(engine, id)).toMatchObject(kept)

  await engine.retryAi(id)
  expect(await settled(engine, id)).toMatchObject(kept)
})

test('an edited note becomes findable by its new meaning', async () => {
  const engine = await space.open({ fetch: fakeAi(() => ({ ...goodDescription, summary: 'Plain.', tags: ['x'] })).fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Untitled thought' })
  await settled(engine, id)
  await engine.update(id, { note: 'waves on the beach' })
  await eventually(async () => (await engine.query({ text: 'ocean' })).total === 1)
})

test('fenced and chatty replies are accepted', async () => {
  const ai = fakeAi(() => 'Sure!\n```json\n' + JSON.stringify(goodDescription) + '\n```')
  const engine = await space.open({ fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', title: 'Quiet corner' })
})

test.each([
  ['not JSON', 'I can not help with that'],
  ['cut off', '{"title": "Quiet'],
  ['wrong shapes', { title: 7, summary: ['x'], tags: 'calm' }],
  ['without tags', { title: 'A', summary: 'B', tags: [] }]
])('a reply that is %s fails plainly and can be tried again', async (_name, bad) => {
  let reply: unknown = bad
  const engine = await space.open({ fetch: fakeAi(() => reply).fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({
    ai: 'failed',
    title: 'Draft',
    aiError: 'The AI answer could not be read. Try again.'
  })
  reply = goodDescription
  await engine.retryAi(id)
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', aiError: '' })
})

test('overlong replies are cut to fit', async () => {
  const tags = Array.from({ length: 40 }, (_, index) => `Tag ${index}`)
  const engine = await space.open({ fetch: fakeAi(() => ({ ...goodDescription, title: 'word '.repeat(40), tags })).fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  const item = await settled(engine, id)
  expect(item.title.length).toBeLessThanOrEqual(60)
  expect(item.tags).toHaveLength(12)
})

test('a busy service is tried again and a refused key is not', async () => {
  const busyTwice = fakeAi((_content, call) => {
    if (call === 1) return new Response('', { status: 429 })
    return call === 2 ? new Response('', { status: 503 }) : goodDescription
  })
  const engine = await space.open({ fetch: busyTwice.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
  expect(busyTwice.chats).toHaveLength(3)
  await engine.close()

  const refused = fakeAi(() => new Response('', { status: 401 }))
  const second = await space.open({ fetch: refused.fetch })
  const other = await second.save({ kind: 'text', text: 'Other' })
  expect(await settled(second, other.id)).toMatchObject({ ai: 'failed', aiError: 'The key was not accepted.' })
  expect(refused.chats).toHaveLength(1)
})

test('an item stays described when only the embedding fails, and is embedded after the next start', async () => {
  const ai = fakeAi(undefined, () => Promise.reject(new Error('down')))
  const engine = await space.open({ fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', title: 'Quiet corner' })
  await engine.close()

  const second = await space.open({ fetch: fakeAi().fetch })
  await eventually(async () => (await second.query({ text: 'workplace desk' })).total === 1)
})

test('everything but AI works without a key, and older items are read once a key is added', async () => {
  vi.stubEnv('MAGPIE_AI_KEY', '')
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  await expect(engine.ask('What did I save?')).rejects.toThrow('Add a key')
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: 'Add a key first.' })
  const one = await engine.save({ kind: 'text', text: 'Linen curtains' })
  const two = await engine.save({ kind: 'text', text: 'Oak table' })
  await engine.update(one.id, { tags: ['home', 'textile'] })
  await engine.update(two.id, { tags: ['home', 'wood'] })
  expect(one.ai).toBe('off')
  expect(await titles(engine.query({ text: 'linen' }))).toEqual(['Linen curtains'])
  expect((await engine.similar(one.id)).map((item) => item.id)).toEqual([two.id])
  expect(ai.chats).toHaveLength(0)

  await engine.updateSettings({ aiKey: 'fresh-key' })
  expect(await settled(engine, one.id)).toMatchObject({ ai: 'ready' })
  await settled(engine, two.id)

  await engine.updateSettings({ aiEnabled: false })
  expect(await engine.save({ kind: 'text', text: 'Later' })).toMatchObject({ ai: 'off' })
})

test('failed items are tried again when the key changes', async () => {
  vi.stubEnv('MAGPIE_AI_KEY', '')
  const inner = fakeAi()
  const engine = await space.open({
    async fetch(url, init) {
      const isAccepted = new Headers(init?.headers).get('authorization') === 'Bearer good'
      return isAccepted ? inner.fetch(url, init) : new Response('', { status: 401 })
    }
  })
  await engine.updateSettings({ aiKey: 'bad' })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'failed' })
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: 'The key was not accepted.' })
  await engine.updateSettings({ aiKey: 'good' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
})

test('answers only point at real saved items', async () => {
  const ai = fakeAi((content) => {
    if (typeof content !== 'string') {
      return { ...goodDescription, title: JSON.stringify(content).includes('Sourdough') ? 'Bread' : 'Desk' }
    }
    const { items } = JSON.parse(content) as { items: { id: string; title: string }[] }
    const bread = items.find((item) => item.title === 'Bread')!
    return { answer: 'You saved Bread.', ids: [bread.id, 'i99', bread.id, '../x'] }
  })
  const engine = await space.open({ fetch: ai.fetch })
  await expect(engine.ask('Anything?')).rejects.toThrow('Save something first')
  const bread = await engine.save({ kind: 'text', text: 'Sourdough' })
  const desk = await engine.save({ kind: 'text', text: 'Office' })
  await Promise.all([settled(engine, bread.id), settled(engine, desk.id)])
  const answer = await engine.ask('What bread did I save?')
  expect(answer.text).toBe('You saved Bread.')
  expect(answer.items.map((item) => item.id)).toEqual([bread.id])
})
