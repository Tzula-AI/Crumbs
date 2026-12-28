import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { SaveInput } from '@shared/types'
import type { Engine } from '../../src/main/engine/contract'
import type { EngineInternals } from '../../src/main/engine/engine'
import { eventually, exampleAi, fakeAi, fakePng, settled, testSpace, type FakeAi, type TestSpace } from './helpers'

let space: TestSpace
let ai: FakeAi
let visited: string[]
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  ai = fakeAi()
  visited = []
  space = testSpace({
    privateAi: exampleAi,
    fetch: (url, init) => {
      if (init?.method === 'POST') return ai.fetch(url, init)
      visited.push(String(url))
      return Promise.resolve(new Response('<title>A chair</title>', { headers: { 'content-type': 'text/html' } }))
    }
  })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const open = (internals: EngineInternals = {}) => space.open({}, { network: { lookup: async () => ['93.184.216.34'] }, ...internals })
const inputs: [string, SaveInput][] = [
  ['note', { kind: 'text', text: 'hush' }],
  ['picture', { kind: 'image', bytes: fakePng(10, 10), note: 'hush' }],
  ['link', { kind: 'url', url: 'https://hush.example/' }]
]

async function untilQueuesPass(engine: Engine, olderId: string): Promise<void> {
  for (let round = 0; round < 2; round++) {
    await engine.retryAi(olderId)
    await settled(engine, olderId)
  }
}

test.each(inputs)('a held %s sends nothing until it is released', async (_kind, input) => {
  const engine = await open()
  const older = await engine.save({ kind: 'url', url: 'https://open.example/' })
  const { id, ai: state } = await engine.saveHeld(input)
  expect(state).toBe('pending')
  await untilQueuesPass(engine, older.id)
  await engine.ask('What did I save yesterday?').catch(() => undefined)
  expect(JSON.stringify([ai.requests, visited])).not.toContain('hush')
  expect(JSON.stringify(ai.requests)).not.toContain('data:image')

  engine.releaseAi(id)
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
  expect(JSON.stringify([ai.requests, visited])).toContain('hush')
})

test.each(inputs)('a held %s that became private is never sent, not even after a restart', async (_kind, input) => {
  const engine = await open()
  const older = await engine.save({ kind: 'url', url: 'https://open.example/' })
  const { id } = await engine.saveHeld(input)
  await engine.update(id, { isPrivate: true })
  engine.releaseAi(id)
  await untilQueuesPass(engine, older.id)
  await engine.close()
  const reopened = await open()
  await untilQueuesPass(reopened, older.id)
  expect(JSON.stringify([ai.requests, visited])).not.toContain('hush')
  expect(await reopened.get(id)).toMatchObject({ isPrivate: true, ai: 'off' })
})

test('a hold that nobody releases ends by itself', async () => {
  const engine = await open({ holdLimitMs: 1 })
  const { id } = await engine.saveHeld({ kind: 'text', text: 'Forgotten' })
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
})

test('a hold lasts two minutes and starts again when it is renewed', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const engine = await open()
    const { id } = await engine.saveHeld({ kind: 'text', text: 'Slow typist' })
    await vi.advanceTimersByTimeAsync(119_000)
    engine.holdAi(id)
    await vi.advanceTimersByTimeAsync(119_000)
    expect(ai.chats).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.waitFor(() => expect(ai.chats).toHaveLength(1))
  } finally {
    vi.useRealTimers()
  }
})

test('a hold does not survive a restart', async () => {
  const engine = await open()
  const { id } = await engine.saveHeld({ kind: 'text', text: 'Before the crash' })
  await engine.close()
  expect(ai.requests).toEqual([])
  expect(await settled(await open(), id)).toMatchObject({ ai: 'ready' })
})

test('holding an item that is being read stops it, and releasing reads it again', async () => {
  const signals: AbortSignal[] = []
  const engine = await space.open({
    fetch: async (url, init) => {
      signals.push(init!.signal!)
      if (signals.length > 1) return ai.fetch(url, init)
      const { promise, reject } = Promise.withResolvers<Response>()
      init!.signal!.addEventListener('abort', () => reject(new Error('stopped')))
      return promise
    }
  })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await eventually(() => signals.length === 1)
  engine.holdAi(id)
  expect(signals[0].aborted).toBe(true)
  expect(await engine.get(id)).toMatchObject({ ai: 'pending', aiError: '' })
  engine.releaseAi(id)
  expect(await settled(engine, id)).toMatchObject({ ai: 'ready' })
})
