import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { HexColor, Query } from '@shared/types'
import { vectorSpace } from '../../src/main/engine/ai/client'
import { colorCloseness, dominantColors, hexToLab } from '../../src/main/engine/colors'
import { exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, type Rgb, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const many = (count: number, color: Rgb): Rgb[] => Array.from({ length: count }, () => color)

test('word search handles endings, unfinished words, accents and word order', async () => {
  const engine = await space.open()
  await engine.save({ kind: 'text', text: 'Brutalist concrete stairs' })
  await engine.save({ kind: 'text', text: 'Café signage in Paris' })
  expect(await titles(engine.query({ text: 'stair concrete' }))).toEqual(['Brutalist concrete stairs'])
  expect(await titles(engine.query({ text: 'brut' }))).toEqual(['Brutalist concrete stairs'])
  expect(await titles(engine.query({ text: 'the cafe' }))).toEqual(['Café signage in Paris'])
  expect(await titles(engine.query({ text: 'volcano' }))).toEqual([])
})

test('a word in the title counts for more than one deep in the text', async () => {
  const engine = await space.open()
  await engine.save({ kind: 'text', text: 'Poster of a festival' })
  await engine.save({ kind: 'text', text: `Shopping\n${'milk eggs flour sugar '.repeat(30)} poster` })
  expect(await titles(engine.query({ text: 'poster' }))).toEqual(['Poster of a festival', 'Shopping'])
})

test.each([
  '"',
  "'; DROP TABLE items; --",
  'a" OR "b',
  'title:plain',
  'NEAR(plain note)',
  'plain*',
  '*',
  '(',
  '-plain',
  '^plain',
  'AND',
  'OR NOT',
  '{title} : plain',
  '\\',
  '\u0000plain',
  '🙂',
  '%_',
  'plain '.repeat(3000),
  '\ud800'
])('search text %j is harmless', async (text) => {
  const engine = await space.open()
  await engine.save({ kind: 'text', text: 'Plain note' })
  const { items, total } = await engine.query({ text })
  expect(total).toBe(items.length)
  expect((await engine.query({})).total).toBe(1)
})

test('filters combine with text and paging reports the full count', async () => {
  const engine = await space.open()
  const board = await engine.createBoard('Set')
  for (let count = 0; count < 5; count++) {
    const { id } = await engine.save({ kind: 'text', text: `Lamp ${count}`, boardId: count < 4 ? board.id : undefined })
    if (count % 2 === 0) await engine.update(id, { tags: ['Light'] })
  }
  await engine.save({ kind: 'image', bytes: fakePng(10, 10), pageTitle: 'Lamp picture', boardId: board.id })
  const combined = await titles(engine.query({ boardId: board.id, tag: 'light', type: 'note', text: 'lamp' }))
  expect(combined.sort()).toEqual(['Lamp 0', 'Lamp 2'])
  const page = await engine.query({ type: 'note', limit: 2, offset: 2 })
  expect(page.total).toBe(5)
  expect(page.items.map((item) => item.title)).toEqual(['Lamp 2', 'Lamp 1'])
  expect(await engine.query({ text: 'lamp', limit: 1 })).toMatchObject({ total: 6, items: [{}] })
})

test('color search finds the shade, prefers where it dominates, and combines with text', async () => {
  const engine = await space.open()
  const save = (pageTitle: string, colors: Rgb[]) =>
    engine.save({ kind: 'image', bytes: fakePng(10, 10, colors), pageTitle })
  await save('Accent wall', [...many(80, [240, 240, 235]), ...many(20, [205, 35, 40])])
  await save('Red wall', many(100, [205, 35, 40]))
  await save('Blue wall', many(100, [30, 60, 200]))
  await save('Red shoe', many(100, [208, 38, 42]))
  expect(await titles(engine.query({ nearColor: '#cd2328' }))).toEqual(['Red wall', 'Red shoe', 'Accent wall'])
  expect(await titles(engine.query({ nearColor: '#cd2328', text: 'wall' }))).toEqual(['Red wall', 'Accent wall'])
  expect(await titles(engine.query({ nearColor: '#1e3cc8' }))).toEqual(['Blue wall'])
  await expect(engine.query({ nearColor: '#zzz' as HexColor })).rejects.toThrow('color')
})

test('the palette leads with the main color, merges near twins and keeps a small vivid accent', () => {
  const greys = [230, 200, 170, 140, 110, 80, 50, 20].flatMap((grey, index) => many(120 - index * 10, [grey, grey, grey]))
  const colors: Rgb[] = [...many(1500, [245, 240, 230]), ...many(400, [243, 238, 229]), ...greys, ...many(12, [255, 40, 0])]
  const palette = dominantColors(Uint8Array.from(colors.flatMap((color) => [...color, 255])))
  expect(palette.length).toBeLessThanOrEqual(6)
  expect(colorCloseness(palette.slice(0, 1), hexToLab('#f5f0e6')!)).toBeGreaterThan(0.9)
  expect(colorCloseness(palette, hexToLab('#ff2800')!)).toBeGreaterThan(0.4)
  const labs = palette.map((hex) => hexToLab(hex)!)
  labs.forEach((one, index) =>
    labs.slice(index + 1).forEach((other) => {
      expect(Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2])).toBeGreaterThan(0.08)
    })
  )
})

test.each([0, 400])('%i bytes of fully transparent pixels have no colors', (size) => {
  expect(dominantColors(new Uint8Array(size))).toEqual([])
})

test('word results still come back when the meaning search hangs', async () => {
  let hang = false
  const ai = fakeAi(undefined, () => (hang ? new Promise(() => {}) : [1, 0]))
  const engine = await space.open({ fetch: ai.fetch, privateAi: exampleAi })
  const { id } = await engine.save({ kind: 'text', text: 'Walnut desk' })
  await settled(engine, id)
  hang = true
  const started = performance.now()
  expect((await engine.query({ text: 'walnut' })).total).toBe(1)
  expect(performance.now() - started).toBeLessThan(1500)
})

test('a library of 5,000 items with vectors answers in under 150 ms', async () => {
  await (await space.open()).close()
  fillLibrary(5000)
  const wantedItem = 4321
  const engine = await space.open({ fetch: fakeAi(undefined, () => [...randomVector(wantedItem)]).fetch, privateAi: exampleAi })

  const measure = async (name: string, query: Query) => {
    const started = performance.now()
    const result = await engine.query({ limit: 60, ...query })
    const took = performance.now() - started
    console.log(`5,000 items, ${name}: ${took.toFixed(1)} ms, ${result.total} found`)
    expect(took).toBeLessThan(150)
    return result
  }
  await fullAnswer(engine, { text: 'zebra' })
  await fullAnswer(engine, { text: 'design poster' })
  const first = await measure('meaning only', { text: 'zebra' })
  expect(first.items[0].title).toMatch(/ 4321$/)
  await measure('common word and meaning', { text: 'design poster' })
  await measure('word in every item', { text: 'design' })
  await measure('word, meaning, tag and color', { text: 'design', tag: 'oak', nearColor: '#cc3344' })
  await measure('color only', { nearColor: '#cc3344' })
  await measure('newest', {})
  await engine.close()

  const withoutVectors = await space.open()
  const started = performance.now()
  await withoutVectors.similar(first.items[0].id)
  expect(performance.now() - started).toBeLessThan(150)
}, 60_000)

function randomVector(seed: number): Float32Array {
  let state = seed * 7919 + 1
  const vector = Float32Array.from({ length: 1536 }, () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647 - 0.5
  })
  const length = Math.hypot(...vector)
  return vector.map((value) => value / length)
}

function fillLibrary(count: number): void {
  const words = ['oak', 'neon', 'poster', 'serif', 'concrete', 'linen', 'synth', 'garden', 'glass', 'paper', 'mono']
  const word = (index: number) => words[index % words.length]
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  const insertItem = db.prepare(
    `INSERT INTO items (id, type, title, note, summary, tags, palette, url, source, artist, artwork_url, created_at, ai, page)
     VALUES (?, 'note', ?, '', ?, ?, ?, '', '', '', '', ?, 'ready', 'none')`
  )
  const insertWords = db.prepare(
    `INSERT INTO item_words (rowid, title, note, summary, tags, artist, source, url, readable_text)
     VALUES (?, ?, '', ?, ?, '', '', '', ?)`
  )
  const insertVector = db.prepare(
    `INSERT INTO embeddings (item_seq, space, text_version, vector) VALUES (?, ?, 0, ?)`
  )
  const embeddingSpace = vectorSpace('https://ai.example.com/v1', 'embed')
  db.exec('BEGIN')
  for (let index = 0; index < count; index++) {
    const title = `${word(index)} ${word(index * 7 + 3)} ${index}`
    const summary = `A ${word(index * 3)} scene with ${word(index * 5 + 1)} and design details`
    const color = `#${(index * 3331).toString(16).padStart(6, '0').slice(-6)}`
    const { lastInsertRowid } = insertItem.run(
      crypto.randomUUID(),
      title,
      summary,
      JSON.stringify([word(index), word(index + 4)]),
      JSON.stringify([color, '#eeeeee', '#222222']),
      index
    )
    insertWords.run(lastInsertRowid, title, summary, word(index), `${summary} `.repeat(20))
    insertVector.run(lastInsertRowid, embeddingSpace, new Uint8Array(randomVector(index).buffer))
  }
  db.exec('COMMIT')
  db.close()
}

test('several types are ranked together, best match first, and paged as one list', async () => {
  const engine = await space.open()
  await engine.save({ kind: 'text', text: 'Notes', note: 'a long text that mentions rain once among many other words' })
  const song = await engine.save({ kind: 'music', title: 'Rain', artist: 'Ana' })
  const sound = await engine.save({ kind: 'sound', bytes: Uint8Array.from([0x49, 0x44, 0x33]), mime: '', durationMs: 1, waveform: [], note: 'Street with rain' })
  const audio = await engine.query({ text: 'rain', types: ['sound', 'music'] })
  expect(audio).toMatchObject({ total: 2, items: [{ id: song.id }, { id: sound.id }] })
  expect(await engine.query({ types: ['sound', 'music'], limit: 1, offset: 1 })).toMatchObject({ total: 2, items: [{ id: song.id }] })
  expect((await engine.query({ types: [] })).total).toBe(3)
  expect((await engine.query({ type: 'music', types: ['sound', 'music'] })).total).toBe(1)
})
