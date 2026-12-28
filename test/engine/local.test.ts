import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import { styleRules } from '../../src/main/engine/styles'
import { FakeReader } from './fake-reader'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, type Rgb, type TestSpace } from './helpers'

const cat: Rgb = [200, 90, 40]
const sea: Rgb = [20, 60, 220]
const blank: Rgb = [128, 128, 128]
let space: TestSpace
let reader: FakeReader
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  reader = new FakeReader()
  space = testSpace({ localReader: reader })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const open = () => space.open({}, { localRestShare: 0 })
const savePicture = (engine: Engine, color: Rgb, title: string) => engine.save({ kind: 'image', bytes: fakePng(40, 30, [color]), title })
const untilRead = (engine: Engine) =>
  eventually(async () => {
    const { state, itemsLeft } = await engine.localSearchStatus()
    return state === 'on' && !itemsLeft
  })

test('nothing is downloaded or read until it is turned on', async () => {
  const install = vi.spyOn(reader, 'install')
  const engine = await open()
  await savePicture(engine, cat, 'One')
  expect(await engine.query({ text: 'cat' })).toMatchObject({ total: 0 })
  expect(await engine.settings()).toMatchObject({ localSearch: 'off' })
  expect(await engine.localSearchStatus()).toEqual({ state: 'off', downloadBytes: 100, receivedBytes: 0, itemsLeft: 0, itemsFailed: 0, waitsForPower: false, error: '' })
  await engine.close()
  await open()
  expect(install).not.toHaveBeenCalled()
  expect(reader.looked).toEqual([])
  expect(reader.asked).toEqual([])
})

test('with AI off, pictures saved before and after are found by meaning, private ones included', async () => {
  const engine = await open()
  await savePicture(engine, cat, 'Before')
  await savePicture(engine, sea, 'Other')
  const download = Promise.withResolvers<void>()
  reader.installation = () => download.promise
  expect(await engine.turnOnLocalSearch()).toMatchObject({ localSearch: 'downloading' })
  download.resolve()
  await engine.save({ kind: 'image', bytes: fakePng(40, 30, [cat]), title: 'Hidden', isPrivate: true })
  await untilRead(engine)
  expect(await engine.settings()).toMatchObject({ localSearch: 'on' })
  expect((await titles(fullAnswer(engine, { text: 'sleeping pet' }))).sort()).toEqual(['Before', 'Hidden'])
  expect(await titles(fullAnswer(engine, { text: 'big waves' }))).toEqual(['Other'])
  expect(await titles(fullAnswer(engine, { text: 'helicopter' }))).toEqual([])
})

test('exact words come before a match in meaning, and filters apply to both', async () => {
  const engine = await open()
  await savePicture(engine, cat, 'Sofa')
  await engine.save({ kind: 'text', text: 'Cat food' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await titles(fullAnswer(engine, { text: 'cat' }))).toEqual(['Cat food', 'Sofa'])
  expect(await titles(fullAnswer(engine, { text: 'cat', types: ['image'] }))).toEqual(['Sofa'])
  expect(await titles(fullAnswer(engine, { text: 'cat', types: ['note', 'link'] }))).toEqual(['Cat food'])
})

test('words in pictures and on their pages are read, searchable and kept after a restart', async () => {
  reader.words = (bytes) => (bytes[9] === 40 ? 'Quarterly invoice' : bytes[9] === 50 ? 'Second page total' : '')
  const engine = await open()
  const { id } = await savePicture(engine, blank, 'Screen')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await engine.get(id)).toMatchObject({ readableText: 'Quarterly invoice' })
  await engine.addPages(id, [fakePng(50, 50, [cat])])
  await untilRead(engine)
  expect(await engine.wordsIn(id)).toBe('Quarterly invoice\n\nSecond page total')
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Screen'])
  await engine.close()

  const readBefore = reader.looked.length
  const second = await open()
  await untilRead(second)
  expect(await titles(fullAnswer(second, { text: 'invoice total' }))).toEqual(['Screen'])
  expect(await titles(fullAnswer(second, { text: 'pet' }))).toEqual(['Screen'])
  expect(reader.looked).toHaveLength(readBefore)
})

test('asking for the words of a new capture reads it before the backlog', async () => {
  let now = Date.UTC(2026, 0, 1)
  const engine = await space.open({}, { now: () => now, localRestShare: 1_000_000 })
  for (let index = 0; index < 4; index++) await savePicture(engine, blank, `Old ${index}`)
  now += 3_600_000
  reader.words = () => 'Read me'
  await engine.turnOnLocalSearch()
  await eventually(() => reader.looked.length === 1)
  const { id } = await savePicture(engine, cat, 'New')
  expect(await engine.wordsIn(id)).toBe('Read me')
  expect(reader.readWordsOf).toHaveLength(1)
  await eventually(async () => (await engine.localSearchStatus()).itemsLeft === 4)
  expect(reader.looked[1].subarray(12, 15).join()).toBe(cat.join())
})

test('words asked for while turned off or closing end without an answer instead of hanging', async () => {
  const engine = await open()
  const { id } = await savePicture(engine, cat, 'One')
  expect(await engine.wordsIn(id)).toBe('')
  const gate = Promise.withResolvers<void>()
  reader.beforeReading = () => gate.promise
  await engine.turnOnLocalSearch()
  await eventually(() => reader.looked.length === 1)
  const asked = engine.wordsIn(id)
  const closing = engine.close()
  gate.resolve()
  expect(await asked).toBe('')
  await closing
})

test('a failed download says why, keeps trying possible, and an unfinished one goes on after a restart', async () => {
  reader.installation = async (received) => {
    received(40)
    throw new Error('The download stopped. Check your connection and try again.')
  }
  const engine = await open()
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.localSearchStatus()).error !== '')
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'off', receivedBytes: 40, error: expect.stringContaining('connection') })
  reader.installation = async () => undefined
  await engine.close()

  const second = await open()
  await untilRead(second)
  expect(await second.localSearchStatus()).toMatchObject({ state: 'on', error: '' })
})

test('turning off during the download stops it, and turning off later removes the files but keeps the words', async () => {
  let signal: AbortSignal | undefined
  reader.installation = (_received, stopped) => {
    signal = stopped
    const { promise, reject } = Promise.withResolvers<void>()
    stopped.addEventListener('abort', () => reject(stopped.reason))
    return promise
  }
  const engine = await open()
  await engine.turnOnLocalSearch()
  expect(await engine.turnOffLocalSearch()).toMatchObject({ localSearch: 'off' })
  expect(signal!.aborted).toBe(true)
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'off', error: '' })

  reader.installation = async () => undefined
  reader.words = () => 'Invoice'
  await savePicture(engine, cat, 'Bill')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  await engine.turnOffLocalSearch()
  expect(reader.has).toBe('none')
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual([])
  expect(await titles(fullAnswer(engine, { text: 'invoice' }))).toEqual(['Bill'])
})

test('a picture that can not be read does not hold up the others', async () => {
  const engine = await open()
  await savePicture(engine, sea, 'Fine')
  await savePicture(engine, cat, 'Broken')
  reader.beforeReading = async () => {
    if (reader.looked.at(-1)!.subarray(12, 15).join() === cat.join()) throw new Error('Reading took too long.')
  }
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await engine.localSearchStatus()).toMatchObject({ itemsFailed: 1 })
  expect(await titles(fullAnswer(engine, { text: 'waves' }))).toEqual(['Fine'])
})

test('a slow first answer shows words at once and refreshes when it arrives', async () => {
  const onLibraryChange = vi.fn()
  const engine = await space.open({ onLibraryChange }, { localRestShare: 0 })
  await savePicture(engine, cat, 'Sofa')
  await engine.save({ kind: 'text', text: 'Pet insurance' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const loaded = Promise.withResolvers<void>()
  reader.beforeWords = () => loaded.promise
  expect(await engine.query({ text: 'pet' })).toMatchObject({ isPending: true, items: [{ title: 'Pet insurance' }] })
  onLibraryChange.mockClear()
  loaded.resolve()
  await vi.waitFor(() => expect(onLibraryChange).toHaveBeenCalled())
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Pet insurance', 'Sofa'])
  expect(reader.asked).toEqual(['pet'])
})

test('a newer reader reads everything again and ignores what the older one stored', async () => {
  const engine = await open()
  await savePicture(engine, cat, 'Sofa')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  await engine.close()
  reader.versions = { ...reader.versions, look: 'fake/2' }
  const second = await open()
  await untilRead(second)
  expect(reader.looked[1].subarray(12, 15).join()).toBe(cat.join())
  expect(await titles(fullAnswer(second, { text: 'pet' }))).toEqual(['Sofa'])
})

test('deleted items leave no vectors behind', async () => {
  const engine = await open()
  const { id } = await savePicture(engine, cat, 'Sofa')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  await engine.moveToBin([id])
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual([])
  expect(await titles(fullAnswer(engine, { text: 'pet', isInBin: true }))).toEqual(['Sofa'])
  await engine.deleteForever([id])
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  expect(db.prepare('SELECT count(*) AS count FROM views').get()).toEqual({ count: 0 })
  db.close()
})

test('what is read on the computer never sends a private item to AI', async () => {
  reader.words = () => 'hush'
  const ai = fakeAi((content) => (String(content).includes('question') ? { answer: 'Nothing.', ids: [] } : { title: 'T', summary: 'S', tags: ['t'] }))
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  await engine.save({ kind: 'image', bytes: fakePng(40, 30, [cat]), isPrivate: true })
  const note = await engine.save({ kind: 'text', text: 'Open' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  await settled(engine, note.id)
  await engine.ask('Which pet did I save?')
  expect(JSON.stringify(ai.requests)).not.toContain('hush')
})

test('similar pictures and styles use what was seen on the computer', async () => {
  let now = Date.UTC(2026, 0, 1)
  const engine = await space.open({}, { now: () => now, localRestShare: 0 })
  const cats: string[] = []
  for (let index = 0; index < 9; index++) {
    cats.push((await savePicture(engine, cat, `Cat ${index}`)).id)
    await savePicture(engine, index % 2 ? blank : sea, `Other ${index}`)
    now += 12 * 3_600_000
  }
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect((await engine.similar(cats[0], 20)).map(({ id }) => id).sort()).toEqual(cats.slice(1).sort())
  await engine.styleSuggestion()
  now += styleRules.checkEveryMs
  expect((await engine.styleSuggestion())!.items.map(({ id }) => id).sort()).toEqual([...cats].sort())
})

test('a screenshot is named by the words in it, unless the person named it', async () => {
  reader.words = () => 'Finder File Edit View Window Help\n4:43\nQuarterly invoice for the studio\nTotal'
  const engine = await open()
  await engine.turnOnLocalSearch()
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(40, 30, [cat]), pageTitle: 'Screenshot 2026-12-28 at 4.43.00 PM' })
  const own = await engine.save({ kind: 'image', bytes: fakePng(40, 31, [cat]), title: 'Screenshot' })
  await untilRead(engine)
  await eventually(async () => (await engine.get(id))?.title === 'Quarterly invoice for the studio')
  expect((await engine.get(own.id))?.title).toBe('Screenshot')
})
