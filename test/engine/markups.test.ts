import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Mark } from '@shared/marks'
import type { Engine } from '../../src/main/engine/contract'
import { isMoving } from '../../src/main/engine/media'
import { FakeReader } from './fake-reader'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, testSpace, titles, withoutHiding, type FakeAi, type TestSpace } from './helpers'

let space: TestSpace
let engine: Engine
let ai: FakeAi
let reader: FakeReader
beforeEach(async () => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  ai = fakeAi()
  reader = new FakeReader()
  space = testSpace({ localReader: reader })
  engine = await space.open()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const blue = fakePng(40, 30, [[0, 0, 255]])
const marked = fakePng(40, 30, [[255, 0, 0]])
const markedAgain = fakePng(40, 30, [[255, 0, 9]])
const arrow: Mark = { id: 'a', color: 'red', kind: 'arrow', from: { x: 1, y: 2 }, to: { x: 30, y: 20 }, line: 2, head: 12 }
const comment = (text: string, id = 'c', x = 10): Mark => ({ id, color: 'blue', kind: 'comment', at: { x, y: 15 }, text, size: 9 })
const words = (text: string): Mark => ({ id: 't', color: 'yellow', kind: 'text', at: { x: 0, y: 0 }, text, size: 14, lines: text.split('\n'), width: 20 })
const save = (title = 'Orders', isPrivate = false) => engine.save({ kind: 'image', title, isPrivate, bytes: blue })
const mark = (id: string, marks: Mark[], revision = 0, picture: Uint8Array | null = marks.length ? marked : null, page = 0) => engine.saveMarkup(id, page, { revision, marks, picture })
const bytesOf = (file: { path: string } | null) => new Uint8Array(readFileSync(file!.path))
const mediaNames = () => readdirSync(join(space.dir, 'media'))

test('every address gives the finished picture and the original stays as it was', async () => {
  const { id, image, thumb, sizeBytes } = await save()
  const board = await engine.createBoard('Desk', [id])
  const style = await engine.createStyle('Plain', [id])
  expect(await mark(id, [arrow])).toEqual({ revision: 1, hasChangedHidden: false })

  const item = (await engine.get(id))!
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(marked)
  expect(bytesOf(engine.originalPicture(id, 0))).toEqual(blue)
  expect([item.image, item.thumb]).not.toContain(image)
  expect(item.thumb).not.toBe(thumb)
  expect((await engine.board(board.id))!.covers).toEqual([item.thumb])
  expect((await engine.style(style.id))!.covers).toEqual([item.thumb])
  expect(engine.mediaFile('thumb', id)!.path).not.toContain(`${id}.jpg`)
  expect(item.sizeBytes).toBe(sizeBytes)
  expect(await engine.findSame(blue)).toEqual({ id, isBinned: false })
  expect(await engine.markup(id, 0)).toEqual({ problem: '', revision: 1, marks: [arrow] })
})

test('a new save replaces the finished picture, and no marks bring the original back', async () => {
  const { id, image } = await save()
  await mark(id, [arrow])
  const first = (await engine.get(id))!.image
  await mark(id, [arrow, comment('Too wide')], 1, markedAgain)
  expect((await engine.get(id))!.image).not.toBe(first)
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(markedAgain)
  expect(mediaNames()).toHaveLength(2)

  expect(await mark(id, [], 2)).toEqual({ revision: 3, hasChangedHidden: false })
  expect((await engine.get(id))!).toMatchObject({ image, comments: [] })
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(blue)
  expect(mediaNames()).toEqual([`${id}.png`])
  expect((await engine.markup(id, 0)).revision).toBe(3)
})

test('a save from an older state is refused and leaves nothing behind', async () => {
  const { id } = await save()
  const [first, second] = await Promise.allSettled([mark(id, [arrow]), mark(id, [comment('late')], 0, markedAgain)])
  expect(first.status).toBe('fulfilled')
  expect(second).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('changed somewhere else') } })
  await mark(id, [], 1)
  await expect(mark(id, [arrow])).rejects.toThrow('changed somewhere else')
  expect(mediaNames()).toEqual([`${id}.png`])
  await mark(id, [arrow], 2)
  expect(mediaNames()).toHaveLength(2)
})

test('a lost finished picture is never replaced by the original', async () => {
  const { id } = await save()
  await mark(id, [arrow])
  const finished = engine.mediaFile('item', id)!.path
  rmSync(finished)
  expect(engine.mediaFile('item', id)!.path).toBe(finished)
  expect(existsSync(engine.mediaFile('item', id)!.path)).toBe(false)
})

test('marks and pictures that do not fit are refused', async () => {
  const { id } = await save()
  const highlight = { id: 'h', kind: 'highlight', area: { x: 0, y: 0, width: 5, height: 5 } }
  const wrong: unknown[] = [
    [{ ...arrow, kind: 'blur' }], [{ ...arrow, color: 'green' }], [{ ...arrow, to: { x: NaN, y: 1 } }], [{ ...arrow, to: { x: 41, y: 1 } }], [{ ...arrow, line: 0 }],
    [arrow, arrow], [{ ...highlight, color: 'black' }], [{ ...words('one two'), lines: ['one'] }], [{ ...comment('x'.repeat(2001)) }],
    [{ id: 'p', color: 'red', kind: 'pen', points: [], line: 2 }], Array.from({ length: 501 }, (_, at) => comment('', String(at))), 'marks', [null]
  ]
  for (const marks of wrong) await expect(mark(id, marks as Mark[], 0, marked), JSON.stringify(marks).slice(0, 80)).rejects.toThrow('could not be saved')
  await expect(mark(id, [arrow], 0, null)).rejects.toThrow('could not be saved')
  await expect(mark(id, [], 0, marked)).rejects.toThrow('could not be saved')
  await expect(mark(id, [arrow], 0, fakePng(30, 40))).rejects.toThrow('could not be saved')
  expect(mediaNames()).toEqual([`${id}.png`])
  expect((await engine.markup(id, 0)).revision).toBe(0)
  await mark(id, [{ ...highlight, color: 'yellow' } as Mark])
})

test('only still pictures of a size the canvas can draw can be marked up', async () => {
  const problemOf = async (id: string) => (await engine.markup(id, 0)).problem
  expect(await problemOf((await save()).id)).toBe('')
  const part = { name: 'Card', html: '', css: '', fonts: [], spacing: [], svg: '' }
  expect(await problemOf((await engine.save({ kind: 'component', bytes: blue, component: part })).id)).toBe('')
  const video = await engine.save({ kind: 'video', bytes: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]), mime: '', poster: blue, durationMs: 1, width: 40, height: 30 })
  expect(await problemOf(video.id)).toBe('Only pictures can be marked up.')
  await expect(mark(video.id, [arrow])).rejects.toThrow('Only pictures')
  const long = await engine.save({ kind: 'image', bytes: fakePng(40, 33_000) })
  expect(await problemOf(long.id)).toBe('This picture is too large to mark up.')
  expect(await problemOf((await engine.save({ kind: 'image', bytes: fakePng(7, 7) })).id)).toBe('This picture is too small to mark up.')
  expect(await problemOf((await engine.save({ kind: 'image', bytes: fakePng(8, 3) })).id)).toBe('')
  await expect(engine.markup((await engine.save({ kind: 'text', text: 'words' })).id, 0)).rejects.toThrow('no picture')
})

test('moving pictures are told apart from still ones', () => {
  const text = (value: string) => [...value].map((char) => char.charCodeAt(0))
  const chunk = (name: string, length: number) => [0, 0, 0, length, ...text(name), ...Array(length + 4).fill(0)]
  const png = (...chunks: number[][]) => Uint8Array.from([0x89, ...text('PNG'), 13, 10, 26, 10, ...chunk('IHDR', 13), ...chunks.flat()])
  const webp = (kind: string, flags: number) => Uint8Array.from([...text('RIFF'), 0, 0, 0, 0, ...text(`WEBP${kind}`), 10, 0, 0, 0, flags, ...Array(20).fill(0)])
  expect(isMoving(png(chunk('iCCP', 40), chunk('acTL', 8), chunk('IDAT', 4)))).toBe(true)
  expect(isMoving(png(chunk('IDAT', 4), chunk('acTL', 8)))).toBe(false)
  expect(isMoving(png(chunk('IDAT', 4)))).toBe(false)
  expect([isMoving(webp('VP8X', 0x12)), isMoving(webp('VP8X', 0x10)), isMoving(webp('VP8 ', 2))]).toEqual([true, false, false])
  expect(isMoving(Uint8Array.from(text('GIF89a')))).toBe(true)
})

test('each added picture has its own marks', async () => {
  const { id } = await save()
  await engine.addPages(id, [blue, blue])
  const before = (await engine.get(id))!
  await mark(id, [comment('On the second')], 0, marked, 1)
  const item = (await engine.get(id))!
  expect(item.image).toBe(before.image)
  expect(item.pages.map(({ image }, at) => image === before.pages[at].image)).toEqual([false, true])
  expect(item.comments).toEqual([{ page: 1, number: 1, text: 'On the second', color: 'blue', across: 25, down: 50 }])
  expect([0, 1, 2].map((page) => bytesOf(engine.mediaFile('item', id, page)))).toEqual([blue, marked, blue])
  expect(bytesOf(engine.originalPicture(id, 1))).toEqual(blue)
  await expect(mark(id, [arrow], 0, marked, 3)).rejects.toThrow('no picture')
})

test('marks survive the bin and a restart, and deleting for good removes both pictures', async () => {
  const { id } = await save()
  await mark(id, [arrow])
  await engine.moveToBin([id])
  await engine.restoreFromBin([id])
  await engine.close()
  engine = await space.open()
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(marked)
  expect(await engine.markup(id, 0)).toMatchObject({ revision: 1, marks: [arrow] })
  await engine.moveToBin([id])
  await engine.deleteForever([id])
  expect([mediaNames(), readdirSync(join(space.dir, 'thumbs'))]).toEqual([[], []])
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  expect(db.prepare('SELECT count(*) AS count FROM markups').get()).toEqual({ count: 0 })
  db.close()
})

test('marks can still be saved with an item in the bin, but not with one deleted for good', async () => {
  const { id } = await save()
  await engine.moveToBin([id])
  await mark(id, [comment('Kept in the bin')])
  expect(await titles(engine.query({ text: 'bin' }))).toEqual([])
  expect((await engine.findShared({ text: 'bin' })).items).toEqual([])
  await engine.restoreFromBin([id])
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(marked)
  expect(await titles(engine.query({ text: 'bin' }))).toEqual(['Orders'])
  await engine.moveToBin([id])
  await engine.deleteForever([id])
  expect(await mark(id, [arrow], 1)).toBeNull()
  expect(mediaNames()).toEqual([])
})

test('a folder that can not be written to is told in plain words', async () => {
  const { id } = await save()
  const folder = join(space.dir, 'media')
  const files = process.getBuiltinModule('node:fs/promises')
  const { open } = files
  try {
    for (const [code, told] of [['EACCES', 'Crumbs cannot write to its library folder.'], ['ENOSPC', 'There is not enough space on this computer.']]) {
      files.open = async () => { throw Object.assign(new Error(`${code}: refused, open '${folder}/x.partial'`), { code }) }
      syncBuiltinESMExports()
      await expect(mark(id, [arrow])).rejects.toThrow(new Error(told))
    }
  } finally {
    files.open = open
    syncBuiltinESMExports()
  }
  await mark(id, [arrow])
})

test('comments and drawn words are found at once, and a match says it is in a comment', async () => {
  const { id } = await save()
  await save('Other')
  await mark(id, [comment('', 'empty', 1), comment('The refund total is wrong'), words('Move this\nup')])
  const found = await fullAnswer(engine, { text: 'refund' })
  expect(found.items.map((item) => item.id)).toEqual([id])
  expect(found.reasons[id]).toEqual([{ by: 'words', in: ['comment'] }])
  expect(found.items[0].comments).toEqual([{ page: 0, number: 2, text: 'The refund total is wrong', color: 'blue', across: 25, down: 50 }])
  expect(await titles(engine.query({ text: 'move up' }))).toEqual(['Orders'])
  expect((await engine.findShared({ text: 'refund' })).items.map((item) => item.id)).toEqual([id])
  await mark(id, [arrow], 1)
  expect(await titles(engine.query({ text: 'refund' }))).toEqual([])
})

test('a comment on a private save is found only by the person', async () => {
  const { id } = await save('Payslip', true)
  await mark(id, [comment('Check the salary')])
  expect(await titles(engine.query({ text: 'salary' }))).toEqual(['Payslip'])
  expect((await engine.findShared({ text: 'salary' })).items).toEqual([])
  expect(await engine.getShared(id)).toBeNull()
})

test('marking up sends nothing to AI, and a later reading gets the finished picture', async () => {
  await engine.close()
  engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const { id } = await save()
  await settled(engine, id)
  await eventually(() => ai.requests.length === 2)
  await mark(id, [comment('Too close to the edge')])
  const later = await save('Later')
  for (let round = 0; round < 3; round++) {
    await engine.retryAi(later.id)
    await settled(engine, later.id)
  }
  expect(JSON.stringify(ai.requests)).not.toContain('Too close')
  expect(ai.embedded.filter((words) => words.startsWith('Orders'))).toHaveLength(1)
  await engine.retryAi(id)
  await settled(engine, id)
  expect(JSON.stringify(ai.chats.at(-1)!.content)).toContain(Buffer.from(marked).toString('base64'))
})

test('reading on this computer uses the finished picture and learns the comments', async () => {
  const { id } = await save()
  await mark(id, [comment('Invoice for the sofa')])
  await engine.turnOnLocalSearch()
  await eventually(async () => {
    const { state, itemsLeft } = await engine.localSearchStatus()
    return state === 'on' && !itemsLeft
  })
  expect(reader.readWordsOf).toEqual([Buffer.from(marked)])
  expect(reader.passages.join()).toContain('Invoice for the sofa')
  const passages = reader.passages.length
  await mark(id, [comment('Garden bench instead')], 1)
  await eventually(() => reader.passages.length > passages)
  expect(reader.passages.at(-1)).toContain('Garden bench')
  expect(reader.readWordsOf).toHaveLength(1)
})

test('a library from the version before opens with its pictures and can be marked up', async () => {
  const { id } = await save()
  await engine.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`${withoutHiding} DROP TABLE markups; PRAGMA user_version = 12`)
  db.close()
  engine = await space.open()
  expect(await engine.markup(id, 0)).toEqual({ problem: '', revision: 0, marks: [] })
  await mark(id, [arrow])
  expect(bytesOf(engine.mediaFile('item', id))).toEqual(marked)
})
