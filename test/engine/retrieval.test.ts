import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { QueryResult } from '@shared/types'
import type { Engine, LocalReader } from '../../src/main/engine/contract'
import { callers } from '../../src/main/engine/retrieval/retrieve'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, type Rgb, type TestSpace } from './helpers'

const red: Rgb = [200, 40, 40]
const blue: Rgb = [40, 40, 200]

function readerSeeing(looks: (bytes: Uint8Array) => number[], embed: () => Promise<number[]>): LocalReader {
  return {
    versions: { look: 'fake/1', words: 'fake-words/1', parts: 'fake-parts/1', text: 'fake-text/1', sound: 'fake-sound/1' },
    downloadBytes: 1,
    installed: async () => 'pictures',
    install: async () => undefined,
    uninstall: async () => undefined,
    lookAt: async (bytes) => Float32Array.from(looks(bytes)),
    lookAtParts: async () => [],
    readWords: async () => '',
    embedText: async () => Float32Array.from(await embed()),
    embedPassages: async () => [],
    embedSearch: async () => new Float32Array(),
    durationOf: async () => 0,
    hear: async () => ({ moments: [], word: '', speech: '' }),
    embedSound: async () => null,
    close: () => undefined
  }
}

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const picture = (engine: Engine, title: string, color: Rgb, isPrivate = false, boardId?: string) =>
  engine.save({ kind: 'image', bytes: fakePng(40, 30, [color]), title, isPrivate, boardId })
const untilRead = (engine: Engine) => eventually(async () => (await engine.localSearchStatus()).itemsLeft === 0)

test('words are shown while meaning is still on its way, and meaning joins them later', async () => {
  const thinking = Promise.withResolvers<number[]>()
  const shown: QueryResult[] = []
  const searchAgain = () => void engine.query({ text: 'seat' }).then((answer) => shown.push(answer))
  let whenChanged = () => {}
  const engine = await space.open({ onLibraryChange: () => whenChanged(), localReader: readerSeeing(() => [1, 0], () => thinking.promise) }, { localRestShare: 0 })
  await picture(engine, 'Armchair', red)
  await engine.save({ kind: 'text', text: 'Seat fabric' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)

  const first = await engine.query({ text: 'seat' })
  expect(first).toMatchObject({ isPending: true, total: 1, items: [{ title: 'Seat fabric' }] })
  expect(first.reasons[first.items[0].id]).toEqual([{ by: 'words', in: ['title', 'note'] }])
  whenChanged = searchAgain
  thinking.resolve([1, 0])
  await vi.waitFor(() => expect(shown.at(-1)?.isPending).toBe(false))
  const second = shown.at(-1)!
  expect(second).toMatchObject({ isPending: false, items: [{ title: 'Seat fabric' }, { title: 'Armchair' }] })
  expect(second.reasons[second.items[1].id]).toEqual([{ by: 'look' }])
})

test('the AI service is asked once typing pauses, not for every letter', async () => {
  const ai = fakeAi()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Draft' })
  await settled(engine, id)
  ai.embedded.length = 0
  for (const text of ['of', 'off', 'offi', 'offic', 'office']) await engine.query({ text })
  await fullAnswer(engine, { text: 'office' })
  expect(ai.embedded).toEqual(['office'])
})

test('a service that never answers does not keep a search waiting', async () => {
  let hang = false
  const ai = fakeAi(undefined, () => (hang ? Promise.withResolvers<number[]>().promise : [1, 0]))
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const { id } = await engine.save({ kind: 'text', text: 'Walnut desk' })
  await settled(engine, id)
  hang = true
  expect(await engine.query({ text: 'walnut submarine' })).toMatchObject({ isPending: true, total: 0 })
  expect(await titles(fullAnswer(engine, { text: 'walnut submarine' }))).toEqual(['Quiet corner'])
})

test('a strong match outside a board does not hide a weaker one inside it', async () => {
  const looks = (bytes: Uint8Array) => (bytes[12] === red[0] ? [1, 0] : [0.25, Math.sqrt(0.9375)])
  const engine = await space.open({ localReader: readerSeeing(looks, async () => [1, 0]) }, { localRestShare: 0 })
  const board = await engine.createBoard('Ideas')
  await picture(engine, 'Outside', red)
  await picture(engine, 'Inside', blue, false, board.id)
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await titles(fullAnswer(engine, { text: 'something' }))).toEqual(['Outside'])
  expect(await titles(fullAnswer(engine, { text: 'something', boardId: board.id }))).toEqual(['Inside'])
})

test('private items neither show up for agents nor change what agents see, by words, look or colour', async () => {
  const looks = (bytes: Uint8Array) => (bytes[12] === red[0] ? [1, 0] : [0.25, Math.sqrt(0.9375)])
  const seenWith = async (hasPrivate: boolean) => {
    const own = testSpace({ localReader: readerSeeing(looks, async () => [1, 0]) })
    try {
      const engine = await own.open({}, { localRestShare: 0 })
      await engine.save({ kind: 'text', text: 'Lamp', note: 'oak' })
      await engine.save({ kind: 'text', text: `Lamp and table ${'filler '.repeat(20)}`, note: 'lamp lamp lamp' })
      await engine.save({ kind: 'text', text: 'Oak oak shelf' })
      await picture(engine, 'Shared', blue)
      if (hasPrivate) {
        for (let index = 0; index < 12; index++) await engine.save({ kind: 'text', text: `Secret lamp ${index} ${'long '.repeat(60)}`, isPrivate: true })
        await picture(engine, 'Secret picture', red, true)
      }
      await engine.turnOnLocalSearch()
      await untilRead(engine)
      const seen = []
      for (const query of [{ text: 'lamp' }, { text: 'lamp oak' }, { text: 'oak' }, { text: 'something' }, { nearColor: '#2828c8' as const }, {}]) {
        const { items, total, reasons } = await engine.findShared(query)
        seen.push({ titles: items.map(({ title }) => title), total, reasons: Object.values(reasons) })
      }
      return seen
    } finally {
      await own.cleanUp()
    }
  }
  const without = await seenWith(false)
  expect(without[3].titles).toEqual(['Shared'])
  expect(await seenWith(true)).toEqual(without)
})

test('how common a word is among private items does not change the order agents see', async () => {
  const engine = await space.open()
  const save = (text: string, isPrivate = false) => engine.save({ kind: 'text', text, isPrivate })
  await save('One\nlamp lamp lamp oak')
  await save('Two\nlamp oak oak oak')
  for (let at = 0; at < 5; at++) await save(`Oak ${at}`)
  for (let at = 0; at < 12; at++) await save(`Other ${at}`)
  const order = () => titles(engine.findShared({ text: 'lamp oak' }))
  expect(await order()).toEqual(['One', 'Two'])
  for (let at = 0; at < 40; at++) await save(`Lamp ${at}`, true)
  expect(await order()).toEqual(['One', 'Two'])
  expect((await titles(engine.query({ text: 'lamp oak' })))[0]).toBe('Two')
})

test('an agent can not ask for the bin, and an item made private or shared again follows at once', async () => {
  const engine = await space.open()
  const kept = await engine.save({ kind: 'text', text: 'Lamp one' })
  const thrown = await engine.save({ kind: 'text', text: 'Lamp two' })
  await engine.moveToBin([thrown.id])
  const seen = () => titles(engine.findShared({ text: 'lamp', isInBin: true }))
  expect(await seen()).toEqual(['Lamp one'])
  await engine.update(kept.id, { isPrivate: true })
  expect(await seen()).toEqual([])
  await engine.update(kept.id, { isPrivate: false })
  expect(await seen()).toEqual(['Lamp one'])
})

test('an item held back while it is saved reaches agents only once it is released', async () => {
  const engine = await space.open()
  const { id } = await engine.saveHeld({ kind: 'text', text: 'Lamp' })
  expect(await titles(engine.findShared({ text: 'lamp' }))).toEqual([])
  engine.releaseAi(id)
  expect(await titles(engine.findShared({ text: 'lamp' }))).toEqual(['Lamp'])
})

test('everyone but the person is outside', () => {
  const { person, ...others } = callers
  expect(person.audience).toBe('person')
  for (const caller of Object.values(others)) expect(caller.audience).toBe('outside')
})

test('a match says where its words are', async () => {
  const engine = await space.open()
  const { id } = await engine.save({ kind: 'text', text: 'Café signs', note: 'painted letters' })
  await engine.update(id, { tags: ['lettering'] })
  const placesOf = async (text: string) => (await engine.query({ text })).reasons[id]
  expect(await placesOf('cafe')).toEqual([{ by: 'words', in: ['title', 'note'] }])
  expect(await placesOf('lett')).toEqual([{ by: 'words', in: ['note', 'tags'] }])
})
