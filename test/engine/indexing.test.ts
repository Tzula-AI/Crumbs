import { fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine, PowerSource } from '../../src/main/engine/contract'
import { migrations } from '../../src/main/engine/database'
import { FakeReader } from './fake-reader'
import { eventually, fakePng, fullAnswer, testSpace, titles, withoutSounds, type Rgb, type TestSpace } from './helpers'

const cat: Rgb = [200, 90, 40]
const sea: Rgb = [20, 60, 220]
const minute = 60_000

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

const picture = (engine: Engine, title: string, color: Rgb = cat) => engine.save({ kind: 'image', bytes: fakePng(40, 30, [color]), title })
const left = async (engine: Engine) => (await engine.localSearchStatus()).itemsLeft
const rowsOf = <T>(sql: string): T[] => {
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  try {
    return db.prepare(sql).all() as T[]
  } finally {
    db.close()
  }
}

test('a picture that fails keeps its error, is tried again later, and is given up on in the end', async () => {
  let now = Date.UTC(2026, 0, 1)
  const engine = await space.open({}, { now: () => now, localRestShare: 0, indexRetryMs: [minute, 60 * minute] })
  await picture(engine, 'Sofa')
  let fails = true
  reader.beforeReading = async () => {
    if (fails) throw new Error('Reading took too long.')
  }
  await engine.turnOnLocalSearch()
  await eventually(() => reader.looked.length === 1 && reader.readWordsOf.length === 1)
  await eventually(async () => (await engine.localSearchStatus()).itemsFailed === 1)
  expect(rowsOf(`SELECT stage, state, tries, error FROM index_work WHERE stage IN ('look', 'words') ORDER BY stage`)).toEqual(
    ['look', 'words'].map((stage) => ({ stage, state: 'waiting', tries: 1, error: 'Reading took too long.' }))
  )
  await picture(engine, 'Beach', sea)
  await eventually(() => reader.looked.length === 2)
  await eventually(async () => (await left(engine)) === 0)

  now += minute
  await picture(engine, 'Third', sea)
  await eventually(() => reader.looked.length === 5)
  now += 60 * minute
  fails = false
  await picture(engine, 'Fourth', sea)
  await eventually(async () => (await engine.localSearchStatus()).itemsFailed === 0)
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Sofa'])
})

test('a picture that never works stops being tried, says so, and is tried again when the person turns search on again', async () => {
  let now = Date.UTC(2026, 0, 1)
  const open = () => space.open({}, { now: () => now, localRestShare: 0, indexRetryMs: [minute] })
  let engine = await open()
  await picture(engine, 'Broken')
  reader.beforeReading = async () => {
    throw new Error('Reading was stopped.')
  }
  await engine.turnOnLocalSearch()
  await eventually(() => reader.looked.length === 1 && reader.readWordsOf.length === 1)
  for (let start = 0; start < 3; start++) {
    await engine.close()
    now += 24 * 60 * minute
    engine = await open()
    await eventually(() => rowsOf<{ state: string }>(`SELECT state FROM index_work WHERE stage IN ('look', 'words')`).every(({ state }) => state === 'failed'))
  }
  expect(reader.looked).toHaveLength(2)
  expect(rowsOf<{ state: string }>(`SELECT state FROM index_work WHERE stage IN ('look', 'words')`)).toEqual([{ state: 'failed' }, { state: 'failed' }])
  expect(await engine.localSearchStatus()).toMatchObject({ itemsFailed: 1 })
  reader.beforeReading = async () => undefined
  await engine.turnOffLocalSearch()
  reader.has = 'all'
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.localSearchStatus()).itemsFailed === 0)
})

test('closing in the middle of a picture does not use up a try, and the rest goes on after a restart', async () => {
  const engine = await space.open({}, { localRestShare: 0 })
  for (const title of ['One', 'Two', 'Three']) await picture(engine, title)
  const gate = Promise.withResolvers<void>()
  reader.beforeReading = () => (reader.looked.length === 2 ? gate.promise : Promise.resolve())
  await engine.turnOnLocalSearch()
  await eventually(() => reader.looked.length === 2)
  const closing = engine.close()
  gate.resolve()
  await closing
  const tries = rowsOf<{ tries: number; state: string }>(`SELECT tries, state FROM index_work WHERE state <> 'done'`)
  expect(tries).toEqual([{ tries: 0, state: 'waiting' }])

  reader.beforeReading = async () => undefined
  const second = await space.open({}, { localRestShare: 0 })
  await eventually(async () => (await left(second)) === 0)
  expect((await titles(fullAnswer(second, { text: 'pet' }))).sort()).toEqual(['One', 'Three', 'Two'])
})

test('an index that is killed in the middle of a picture goes on where it was', async () => {
  const child = fork(join(import.meta.dirname, 'killed-while-reading.mjs'), [space.dir], { stdio: 'ignore' })
  const [said] = await once(child, 'message')
  expect(said).toBe('reading')
  child.kill('SIGKILL')
  await once(child, 'exit')
  expect(rowsOf(`SELECT state, tries FROM index_work WHERE stage = 'look' ORDER BY state`)).toEqual([
    { state: 'done', tries: 1 }, { state: 'done', tries: 1 }, { state: 'waiting', tries: 1 }
  ])

  const engine = await space.open({}, { localRestShare: 0 })
  await eventually(async () => (await left(engine)) === 0)
  expect(reader.looked).toHaveLength(2)
  expect(reader.readWordsOf).toHaveLength(4)
  expect((await titles(fullAnswer(engine, { text: 'pet' }))).sort()).toEqual(['Four', 'One', 'Three', 'Two'])
}, 20_000)

test('on battery only new saves are read, and the rest waits for power', async () => {
  let now = Date.UTC(2026, 0, 1)
  let battery = true
  let powerChanged = () => {}
  const power: PowerSource = { isOnBattery: () => battery, whenChanged: (notify) => (powerChanged = notify) }
  const engine = await space.open({ power }, { now: () => now, localRestShare: 0 })
  for (const title of ['Old one', 'Old two']) await picture(engine, title)
  now += 60 * minute
  await engine.turnOnLocalSearch()
  await picture(engine, 'New')
  await eventually(async () => (await left(engine)) === 2)
  expect(await engine.localSearchStatus()).toMatchObject({ waitsForPower: true })
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['New'])
  battery = false
  powerChanged()
  await eventually(async () => (await left(engine)) === 0)
  expect(await engine.localSearchStatus()).toMatchObject({ waitsForPower: false })
})

test('pages keep their own vectors, and deleting for good leaves no vector, text or job', async () => {
  const engine = await space.open({}, { localRestShare: 0 })
  const { id } = await picture(engine, 'Album', sea)
  const other = await picture(engine, 'Other', sea)
  await engine.addPages(id, [fakePng(50, 50, [cat]), fakePng(60, 60, [sea])])
  reader.words = () => 'Printed'
  await engine.turnOnLocalSearch()
  await eventually(async () => (await left(engine)) === 0)
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Album'])
  const counts = () => ['views', 'index_work', 'picture_texts'].map((table) => rowsOf<{ count: number }>(`SELECT count(*) AS count FROM ${table}`)[0].count)
  expect(counts()).toEqual([6, 14, 4])
  await engine.moveToBin([id])
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual([])
  await engine.deleteForever([id])
  expect(counts()).toEqual([2, 4, 1])
  await engine.moveToBin([other.id])
  await engine.emptyBin()
  expect(counts()).toEqual([0, 0, 0])
  expect(rowsOf('SELECT rowid FROM shared_words')).toEqual([])
})

test('a small part of a large picture is found, says where it is, and does not make other pictures look alike', async () => {
  const area = { x: 0, y: 20, width: 20, height: 10 }
  reader.partsOf = (bytes) => (bytes[12] === sea[0] ? [{ area, vector: Float32Array.of(1, 0, 0) }] : [])
  const engine = await space.open({}, { localRestShare: 0 })
  const desktop = await picture(engine, 'Desktop', sea)
  const sofa = await picture(engine, 'Sofa')
  await engine.turnOnLocalSearch()
  await eventually(async () => (await left(engine)) === 0)
  const { items, reasons } = await fullAnswer(engine, { text: 'pet' })
  expect(items.map(({ title }) => title)).toEqual(['Sofa', 'Desktop'])
  expect(reasons[sofa.id]).toEqual([{ by: 'look' }])
  expect(reasons[desktop.id]).toEqual([{ by: 'look', area }])
  expect(await engine.similar(sofa.id)).toEqual([])
  await engine.moveToBin([desktop.id])
  await engine.deleteForever([desktop.id])
  expect(rowsOf(`SELECT part FROM views WHERE space = 'fake/1'`)).toEqual([{ part: 0 }])
})

test('what the last version learned is copied, searchable at once and not read again', async () => {
  const engine = await space.open({}, { localRestShare: 0 })
  const kept = await picture(engine, 'Sofa')
  await engine.addPages(kept.id, [fakePng(50, 50, [sea])])
  const unread = await picture(engine, 'Never read', sea)
  await engine.updateSettings({ theme: 'dark' })
  await engine.close()

  reader.versions = { look: 'siglip-base-224-q4/ppocr5-latin/1', words: 'ppocr5-latin/1', parts: 'fake-parts/1', text: 'fake-text/1', sound: 'fake-sound/1' }
  const before = 9
  const [{ seq }] = rowsOf<{ seq: number }>(`SELECT seq FROM items WHERE id = '${kept.id}'`)
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`
    ${withoutSounds}
    DROP TABLE views; DROP TABLE index_work; DROP TABLE picture_texts; DROP INDEX items_to_search;
    CREATE TABLE local_vectors (item_seq INTEGER NOT NULL REFERENCES items (seq) ON DELETE CASCADE, page INTEGER NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (item_seq, page));
    PRAGMA user_version = ${before};
  `)
  expect(migrations.length).toBeGreaterThan(before)
  const insert = db.prepare('INSERT INTO local_vectors VALUES (?, ?, ?)')
  insert.run(seq, 0, new Uint8Array(Float32Array.of(1, 0, 0).buffer))
  insert.run(seq, 1, new Uint8Array(Float32Array.of(0, 1, 0).buffer))
  db.prepare(`UPDATE items SET local_text = 'Old words', local_space = ? WHERE id = ?`).run(reader.versions.look, kept.id)
  db.prepare(`UPDATE items SET local_space = ? WHERE id = ?`).run(reader.versions.look, unread.id)
  db.prepare(`INSERT OR REPLACE INTO settings (name, value) VALUES ('wantsLocalSearch', 'true')`).run()
  db.close()

  const gate = Promise.withResolvers<void>()
  reader.beforeReading = () => gate.promise
  const upgraded = await space.open({}, { localRestShare: 0 })
  if ((await upgraded.localSearchStatus()).state !== 'on') await upgraded.turnOnLocalSearch()
  expect(await titles(fullAnswer(upgraded, { text: 'pet' }))).toEqual(['Sofa'])
  expect(await titles(fullAnswer(upgraded, { text: 'waves' }))).toEqual(['Sofa'])
  expect(await upgraded.wordsIn(kept.id)).toBe('Old words')
  gate.resolve()
  await eventually(async () => (await left(upgraded)) === 0)
  expect(reader.looked).toHaveLength(1)
  expect((await titles(fullAnswer(upgraded, { text: 'waves' }))).sort()).toEqual(['Never read', 'Sofa'])
})
