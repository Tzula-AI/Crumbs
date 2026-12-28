import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine, LocalReader } from '../../src/main/engine/contract'
import { styleRules } from '../../src/main/engine/styles'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, type Rgb, type TestSpace } from './helpers'

const cat: Rgb = [200, 90, 40]
const sea: Rgb = [20, 60, 220]
const blank: Rgb = [128, 128, 128]
const meanings: [words: RegExp, color: Rgb, axis: number][] = [
  [/cat|pet/, cat, 0],
  [/sea|wave/, sea, 1]
]

class FakeReader implements LocalReader {
  space = 'fake/1'
  readonly downloadBytes = 100
  installed = false
  closed = 0
  readonly read: Uint8Array[] = []
  readonly asked: string[] = []
  words: (bytes: Uint8Array) => string = () => ''
  beforeReading: () => Promise<void> = async () => undefined
  beforeWords: () => Promise<void> = async () => undefined
  installation: (received: (bytes: number) => void, stopped: AbortSignal) => Promise<void> = async () => undefined

  async isInstalled() {
    return this.installed
  }
  async install(received: (bytes: number) => void, stopped: AbortSignal) {
    await this.installation(received, stopped)
    stopped.throwIfAborted()
    this.installed = true
  }
  async uninstall() {
    this.installed = false
  }
  async readPicture(bytes: Uint8Array) {
    this.read.push(bytes)
    await this.beforeReading()
    const color = bytes.subarray(12, 15).join()
    const axis = meanings.find(([, known]) => known.join() === color)?.[2] ?? 2
    return { vector: Float32Array.from([0, 1, 2], (at) => (at === axis ? 1 : 0)), text: this.words(bytes) }
  }
  async embedText(words: string) {
    this.asked.push(words)
    await this.beforeWords()
    const axis = meanings.find(([known]) => known.test(words))?.[2]
    return Float32Array.from([0, 1, 2], (at) => (at === axis ? 1 : 0))
  }
  close() {
    this.closed++
  }
}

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
    const { state, picturesLeft } = await engine.localSearchStatus()
    return state === 'on' && !picturesLeft
  })

test('nothing is downloaded or read until it is turned on', async () => {
  const install = vi.spyOn(reader, 'install')
  const engine = await open()
  await savePicture(engine, cat, 'One')
  expect(await engine.query({ text: 'cat' })).toMatchObject({ total: 0 })
  expect(await engine.settings()).toMatchObject({ localSearch: 'off' })
  expect(await engine.localSearchStatus()).toEqual({ state: 'off', downloadBytes: 100, receivedBytes: 0, picturesLeft: 0, error: '' })
  await engine.close()
  await open()
  expect(install).not.toHaveBeenCalled()
  expect(reader.read).toEqual([])
  expect(reader.asked).toEqual([])
})

test('with AI off, pictures saved before and after are found by meaning, private ones included', async () => {
  const engine = await open()
  await savePicture(engine, cat, 'Before')
  await savePicture(engine, sea, 'Other')
  expect(await engine.turnOnLocalSearch()).toMatchObject({ localSearch: 'downloading' })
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

  const readBefore = reader.read.length
  const second = await open()
  await untilRead(second)
  expect(await titles(fullAnswer(second, { text: 'invoice total' }))).toEqual(['Screen'])
  expect(await titles(fullAnswer(second, { text: 'pet' }))).toEqual(['Screen'])
  expect(reader.read).toHaveLength(readBefore)
})

test('asking for the words of a new capture reads it before the backlog', async () => {
  let now = Date.UTC(2026, 0, 1)
  const engine = await space.open({}, { now: () => now, localRestShare: 1_000_000 })
  for (let index = 0; index < 4; index++) await savePicture(engine, blank, `Old ${index}`)
  now += 3_600_000
  reader.words = () => 'Read me'
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.localSearchStatus()).picturesLeft === 3)
  const { id } = await savePicture(engine, cat, 'New')
  expect(await engine.wordsIn(id)).toBe('Read me')
  expect(await engine.localSearchStatus()).toMatchObject({ picturesLeft: 3 })
})

test('words asked for while turned off or closing end without an answer instead of hanging', async () => {
  const engine = await open()
  const { id } = await savePicture(engine, cat, 'One')
  expect(await engine.wordsIn(id)).toBe('')
  const gate = Promise.withResolvers<void>()
  reader.beforeReading = () => gate.promise
  await engine.turnOnLocalSearch()
  await eventually(() => reader.read.length === 1)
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
  expect(reader.installed).toBe(false)
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual([])
  expect(await titles(fullAnswer(engine, { text: 'invoice' }))).toEqual(['Bill'])
})

test('a picture that can not be read is tried twice and does not hold up the others', async () => {
  const engine = await open()
  await savePicture(engine, sea, 'Fine')
  await savePicture(engine, cat, 'Broken')
  reader.beforeReading = async () => {
    if (reader.read.at(-1)!.subarray(12, 15).join() === cat.join()) throw new Error('Reading took too long.')
  }
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(reader.read).toHaveLength(3)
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
  reader.space = 'fake/2'
  const second = await open()
  await untilRead(second)
  expect(reader.read).toHaveLength(2)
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
  expect(db.prepare('SELECT count(*) AS count FROM local_vectors').get()).toEqual({ count: 0 })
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
