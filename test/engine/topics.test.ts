import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import { FakeReader } from './fake-reader'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
let reader: FakeReader
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  reader = new FakeReader()
  reader.has = 'all'
  space = testSpace({ localReader: reader })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const open = () => space.open({}, { localRestShare: 0 })
const untilRead = (engine: Engine) =>
  eventually(async () => {
    const { itemsLeft, receivedBytes, downloadBytes } = await engine.localSearchStatus()
    return !itemsLeft && receivedBytes === downloadBytes
  })

test('a note is found by what it is about, without AI, private ones included for the person only', async () => {
  const engine = await open()
  await engine.save({ kind: 'text', text: 'Tomato seedlings need repotting' })
  await engine.save({ kind: 'text', text: 'Salary talk with Ada', isPrivate: true })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const garden = await fullAnswer(engine, { text: 'garden' })
  expect(garden.items.map(({ title }) => title)).toEqual(['Tomato seedlings need repotting'])
  expect(garden.reasons[garden.items[0].id]).toEqual([{ by: 'topic' }])
  expect(await titles(fullAnswer(engine, { text: 'money' }))).toEqual(['Salary talk with Ada'])
  expect(await titles(engine.findShared({ text: 'garden' }))).toEqual(['Tomato seedlings need repotting'])
  expect(await titles(engine.findShared({ text: 'money' }))).toEqual([])
})

test('what AI and the chat are sent is the same with and without private items in the library', async () => {
  const sentWith = async (hasPrivate: boolean) => {
    const sent: string[] = []
    const ownReader = new FakeReader()
    ownReader.has = 'all'
    const own = testSpace({ localReader: ownReader })
    try {
      const engine = await own.open(
        {
          privateAi: { ...exampleAi, embedModel: '' },
          fetch: async (_url, init) => {
            const body = String(init?.body)
            if (body.includes('question') || body.includes('Question')) sent.push(body.replace(/\\*"now\\*":\\*"[^"]*"/g, ''))
            return Response.json({ choices: [{ message: { content: JSON.stringify({ title: 'Note', summary: 'Plain.', tags: ['x'], answer: 'Fine.', ids: [], words: ['shelf'] }) } }] })
          }
        },
        { localRestShare: 0, now: () => Date.UTC(2026, 5, 1, 12) }
      )
      const newer = Array.from({ length: 12 }, (_, at) => `Receipt ${at}`)
      for (const text of ['Tomato seedlings', 'Garden shed', 'Oak shelf', ...newer]) await settled(engine, (await engine.save({ kind: 'text', text })).id)
      if (hasPrivate) for (let at = 0; at < 30; at++) await engine.save({ kind: 'text', text: `Garden shelf secret ${at}`, isPrivate: true })
      await engine.turnOnLocalSearch()
      await untilRead(engine)
      await engine.ask('What about the garden?')
      const { id } = await engine.sendToChat({ text: 'Show my garden shelf' })
      await eventually(async () => !['searching', 'writing'].includes((await engine.chat(id))!.messages.at(-1)!.state))
      return sent
    } finally {
      await own.cleanUp()
    }
  }
  const without = await sentWith(false)
  expect(without.length).toBeGreaterThanOrEqual(2)
  expect(without.join()).toContain('Garden shed')
  expect(await sentWith(true)).toEqual(without)
})

test('words read from a picture count for what it is about', async () => {
  reader.words = () => 'Invoice for June'
  const engine = await open()
  await engine.save({ kind: 'image', bytes: fakePng(40, 30) })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await titles(fullAnswer(engine, { text: 'money' }))).toEqual(['Picture'])
})

test('changed text is read again, and other changes are not', async () => {
  const engine = await open()
  const { id } = await engine.save({ kind: 'text', text: 'Tomato seedlings' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const board = await engine.createBoard('Set', [id])
  await engine.update(id, { isPrivate: true })
  await untilRead(engine)
  expect(reader.passages).toHaveLength(1)
  await engine.update(id, { title: 'Salary', note: 'Salary review' })
  await eventually(() => reader.passages.length === 2)
  await untilRead(engine)
  expect(await titles(fullAnswer(engine, { text: 'money', boardId: board.id }))).toEqual(['Salary'])
  expect(await titles(fullAnswer(engine, { text: 'garden' }))).toEqual([])
})

test('someone who already has the picture models keeps searching while the text model arrives', async () => {
  reader.has = 'pictures'
  const download = Promise.withResolvers<void>()
  reader.installation = async (received) => {
    received(80)
    await download.promise
  }
  const engine = await open()
  await engine.save({ kind: 'image', bytes: fakePng(40, 30, [[200, 90, 40]]), title: 'Sofa' })
  await engine.save({ kind: 'text', text: 'Tomato seedlings' })
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.localSearchStatus()).itemsLeft === 0)
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'on', receivedBytes: 80, downloadBytes: 100, error: '' })
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Sofa'])
  expect(await titles(fullAnswer(engine, { text: 'garden' }))).not.toContain('Tomato seedlings')
  download.resolve()
  await untilRead(engine)
  expect(await titles(fullAnswer(engine, { text: 'garden' }))).toEqual(['Tomato seedlings'])
  expect(reader.looked).toHaveLength(1)
})

test('when the text model can not be downloaded, search by look stays on, says why, and can be tried again', async () => {
  reader.has = 'pictures'
  reader.installation = async () => {
    throw new Error('The download stopped. Check your connection and try again.')
  }
  const engine = await open()
  await engine.save({ kind: 'image', bytes: fakePng(40, 30, [[200, 90, 40]]), title: 'Sofa' })
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.localSearchStatus()).error !== '')
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'on', error: expect.stringContaining('connection') })
  await eventually(async () => (await engine.localSearchStatus()).itemsLeft === 0)
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Sofa'])
  reader.installation = async () => undefined
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'on', error: '' })
})

test('once this computer knows every text, the AI service is no longer asked about searches', async () => {
  const ai = fakeAi()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  const { id } = await engine.save({ kind: 'text', text: 'Tomato seedlings' })
  await settled(engine, id)
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  ai.embedded.length = 0
  await fullAnswer(engine, { text: 'garden' })
  await engine.findShared({ text: 'garden shed' })
  expect(ai.embedded).toEqual([])
})

test('deleting a note for good leaves nothing of what it is about', async () => {
  const engine = await open()
  const { id } = await engine.save({ kind: 'text', text: 'Tomato seedlings' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  const counts = () => ['views', 'index_work'].map((table) => db.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count)
  expect(counts()).toEqual([1, 1])
  await engine.moveToBin([id])
  await engine.deleteForever([id])
  expect(counts()).toEqual([0, 0])
  db.close()
})
