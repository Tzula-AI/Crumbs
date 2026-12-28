import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, goodDescription, meaningVector, offline, otherAi, settled, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace({ privateAi: exampleAi })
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
  expect(await titles(fullAnswer(engine, { text: 'somewhere to work' }))).toEqual(['Quiet corner'])
  expect(await titles(fullAnswer(engine, { text: 'ocean' }))).toEqual([])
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
  space = await withoutPrivateAi()
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch })
  await expect(engine.ask('What did I save?')).rejects.toThrow('Choose an AI service')
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: 'Choose an AI service first.' })
  const one = await engine.save({ kind: 'text', text: 'Linen curtains' })
  const two = await engine.save({ kind: 'text', text: 'Oak table' })
  await engine.update(one.id, { tags: ['home', 'textile'] })
  await engine.update(two.id, { tags: ['home', 'wood'] })
  expect(one.ai).toBe('off')
  expect(await titles(engine.query({ text: 'linen' }))).toEqual(['Linen curtains'])
  expect((await engine.similar(one.id)).map((item) => item.id)).toEqual([two.id])
  expect(ai.chats).toHaveLength(0)

  await engine.updateSettings({ ...otherAi, aiKey: 'fresh-key' })
  expect(await settled(engine, one.id)).toMatchObject({ ai: 'ready' })
  await settled(engine, two.id)

  await engine.updateSettings({ aiEnabled: false })
  expect(await engine.save({ kind: 'text', text: 'Later' })).toMatchObject({ ai: 'off' })
})

test('failed items are tried again when the key changes', async () => {
  space = await withoutPrivateAi()
  const inner = fakeAi()
  const engine = await space.open({
    async fetch(url, init) {
      const isAccepted = new Headers(init?.headers).get('authorization') === 'Bearer good'
      return isAccepted ? inner.fetch(url, init) : new Response('', { status: 401 })
    }
  })
  await engine.updateSettings({ ...otherAi, aiKey: 'bad' })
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

test.each([
  ['readable', goodDescription],
  ['unreadable', 'no JSON here']
])('nothing more is sent once AI is turned off while a %s description is on its way', async (_name, reply) => {
  const description = Promise.withResolvers<unknown>()
  const ai = fakeAi(() => description.promise)
  const signals: (AbortSignal | null | undefined)[] = []
  const engine = await space.open({
    fetch(url, init) {
      signals.push(init?.signal)
      return ai.fetch(url, init)
    }
  })
  const { id } = await engine.save({ kind: 'text', text: 'Private' })
  await eventually(() => ai.chats.length === 1)
  await engine.updateSettings({ aiEnabled: false })
  expect(signals[0]!.aborted).toBe(true)
  description.resolve(reply)
  await engine.close()
  expect(signals).toHaveLength(1)

  const reopened = await space.open()
  expect(await reopened.get(id)).toMatchObject({ ai: 'off', title: 'Private', aiSummary: '' })
})

test('work in progress starts again on the new server and the old one hears nothing more', async () => {
  const oldReply = Promise.withResolvers<unknown>()
  const oldServer = fakeAi(() => oldReply.promise)
  const newServer = fakeAi()
  const engine = await space.open({
    fetch: (url, init) => (String(url).startsWith('https://new.example/') ? newServer : oldServer).fetch(url, init)
  })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await eventually(() => oldServer.chats.length === 1)
  await engine.updateSettings({ ...otherAi, aiKey: 'new-key' })
  oldReply.resolve({ ...goodDescription, title: 'From the old server' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready', title: 'Quiet corner' })
  expect(oldServer.chats).toHaveLength(1)
  expect(oldServer.embedded).toHaveLength(0)
})

test('changing the server embeds items again without describing them again', async () => {
  const oldServer = fakeAi()
  const newServer = fakeAi(undefined, (text) => meaningVector(text).reverse())
  const engine = await space.open({
    fetch: (url, init) => (String(url).startsWith('https://new.example/') ? newServer : oldServer).fetch(url, init)
  })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await settled(engine, id)
  await engine.updateSettings({ ...otherAi, aiKey: 'new-key' })
  await eventually(() => newServer.embedded.length === 1)
  await eventually(async () => (await engine.query({ text: 'workplace' })).total === 1)
  expect(newServer.chats).toHaveLength(0)
})

test('a saved key that can not be opened is named as the problem and recovers when pasted again', async () => {
  space = await withoutPrivateAi()
  const problem = 'The saved key could not be opened. Paste it again in Settings.'
  const { fetch } = fakeAi()
  const first = await space.open({ fetch })
  const early = await first.save({ kind: 'text', text: 'Early' })
  await first.close()
  const second = await space.open({ fetch: offline })
  await second.updateSettings({ ...otherAi, aiKey: 'good-key' })
  await second.close()

  const refusing = {
    encrypt: (plain: string) => new TextEncoder().encode(plain),
    decrypt(sealed: Uint8Array): string {
      const text = new TextDecoder().decode(sealed)
      if (text !== 'pasted-again') throw new Error('Keychain refused')
      return text
    }
  }
  const engine = await space.open({ fetch, secrets: refusing })
  const late = await engine.save({ kind: 'text', text: 'Late' })
  expect(await engine.settings()).toMatchObject({ hasKey: true })
  for (const { id } of [early, late]) expect(await engine.get(id)).toMatchObject({ ai: 'failed', aiError: problem })
  await engine.retryAi(late.id)
  expect(await engine.get(late.id)).toMatchObject({ ai: 'failed', aiError: problem })
  expect(await engine.checkAiConnection()).toEqual({ ok: false, error: problem })
  await expect(engine.ask('Anything?')).rejects.toThrow(problem)

  await engine.updateSettings({ aiKey: 'pasted-again' })
  for (const { id } of [early, late]) expect(await settled(engine, id)).toMatchObject({ ai: 'ready', aiError: '' })
})

test('items recover by themselves when the saved key opens at the next start', async () => {
  space = await withoutPrivateAi()
  const secrets = (decrypt: () => string) => ({ encrypt: () => new Uint8Array([1]), decrypt })
  const refuse = () => {
    throw new Error('Keychain refused')
  }
  const engine = await space.open({ secrets: secrets(refuse) })
  await engine.updateSettings({ ...otherAi, aiKey: 'good-key' })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  expect(await engine.get(id)).toMatchObject({ ai: 'failed' })
  await engine.close()
  const reopened = await space.open({ fetch: fakeAi().fetch, secrets: secrets(() => 'good-key') })
  expect(await settled(reopened, id)).toMatchObject({ ai: 'ready', aiError: '' })
})

async function withoutPrivateAi(): Promise<TestSpace> {
  await space.cleanUp()
  return testSpace()
}
