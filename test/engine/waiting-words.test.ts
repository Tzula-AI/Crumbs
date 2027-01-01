import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import { FakeReader } from './fake-reader'
import { exampleAi, fakeAi, settled, testSpace, type TestSpace } from './helpers'
import { block, clean, covered, open, secretWord, told } from './hidden-pictures'

let space: TestSpace
let engine: Engine
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace({ localReader: new FakeReader() })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const start = async () => (engine = await space.open({ privateAi: exampleAi, fetch: fakeAi(told).fetch }))
const restart = async () => {
  await engine.close()
  return start()
}
const hide = (id: string) => engine.saveMarkup(id, 0, { revision: 0, marks: [block()], picture: covered })
const savePicture = async (title?: string, bytes = open) => {
  const { id } = await engine.save({ kind: 'image', bytes, title })
  return (await settled(engine, id)).id
}
const rewrite = (id: string, change: { title?: string; note?: string; addTags?: string[] }) =>
  engine.changeForAgent('Codex', { do: 'edit', ids: [id], addTags: [], removeTags: [], ...change })
const putBackAll = async (id: string) => {
  for (const words of (await engine.get(id))!.hideNotice!.taken) engine.putBackTaken(words.id)
  return (await engine.get(id))!
}
const counted = (sql: string) => {
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'), { readOnly: true })
  const { count } = db.prepare(`SELECT count(*) AS count FROM ${sql}`).get() as { count: number }
  db.close()
  return count
}

test.each<[string, (id: string) => Promise<unknown>]>([
  ['is deleted for good', (id) => engine.deleteForever([id])],
  ['goes when the bin is emptied', () => engine.emptyBin()],
  ['leaves the bin by itself after 30 days', async () => {
    await engine.close()
    const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
    db.exec(`UPDATE items SET binned_at = binned_at - ${31 * 24 * 60 * 60 * 1000} WHERE binned_at IS NOT NULL`)
    db.close()
    await start()
  }]
])('words taken off other things are kept, and not shared, when the hidden picture %s', async (_, goes) => {
  await start()
  const [id, lamp, chair] = [await savePicture(), await savePicture('Lamp', clean), await savePicture('Chair', clean)]
  await rewrite(lamp, { note: 'Goes with the zebrafish' })
  await engine.update(lamp, { note: 'Goes with the zebrafish, ask Bo' })
  await rewrite(chair, { addTags: ['zebrafish'] })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Zebrafish board', ids: [chair], mayCreate: true })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'style', name: 'Zebrafish style', ids: [chair], mayCreate: true })
  await hide(id)
  engine.finishMarking(id)
  await settled(engine, id)
  await engine.moveToBin([id])
  await goes(id)
  expect(counted('items')).toBe(2)
  const [[board], [style]] = [await engine.boards(), await engine.styles()]
  expect([board.name, style.name]).toEqual(['Board', 'Style'])
  const shared = [await engine.getShared(lamp), await engine.getShared(chair), await engine.findShared({}), await engine.boards(), await engine.stylesForAgents()]
  expect(JSON.stringify(shared)).not.toMatch(secretWord)
  expect(counted("items WHERE title || note || tags || summary || hide_notice LIKE '%zebrafish%'")).toBe(0)
  const off = [lamp, chair, board.id, style.id].map((owner) => engine.takenOff(owner))
  expect(off.map((taken) => taken.map(({ kind, words }) => [kind, ...words]))).toEqual([
    [['note', 'Goes with the zebrafish, ask Bo']], [['tags', 'zebrafish']], [['board', 'Zebrafish board']], [['style', 'Zebrafish style']]
  ])
  for (const [{ id: takenId }] of [off[0], off[2]]) engine.putBackTaken(takenId)
  for (const [{ id: takenId }] of [off[1], off[3]]) engine.deleteTaken(takenId)
  expect(await engine.get(lamp)).toMatchObject({ title: 'Lamp', note: 'Goes with the zebrafish, ask Bo' })
  expect((await engine.boards())[0].name).toBe('Zebrafish board')
  expect((await engine.styles())[0].name).toBe('Style')
  expect(counted('taken_words')).toBe(0)
})

test('the other thing shows the words taken off it until the person answers there or on the hidden picture', async () => {
  await start()
  const [id, lamp, chair] = [await savePicture(), await savePicture('Lamp', clean), await savePicture('Chair', clean)]
  for (const other of [lamp, chair]) await rewrite(other, { note: 'Goes with the zebrafish' })
  await rewrite(id, { note: 'A zebrafish' })
  await engine.update(id, { note: 'A zebrafish for Bo' })
  await hide(id)
  expect(engine.takenOff(id)).toEqual([])
  const [words] = engine.takenOff(lamp)
  expect(words).toMatchObject({ kind: 'note', words: ['Goes with the zebrafish'], ownerId: lamp, ownerName: 'Lamp' })
  engine.putBackTaken(words.id)
  expect(engine.takenOff(lamp)).toEqual([])
  expect((await engine.get(id))!.hideNotice).toMatchObject({ items: [{ id: lamp, title: 'Lamp' }], taken: [{ ownerId: id }, { ownerId: chair }] })
  engine.closeHideNotice(id)
  expect(engine.takenOff(chair)).toEqual([])
  expect(counted('taken_words')).toBe(0)
})

test('a title or name the person typed since waits when the old one is put back, and can be put back too', async () => {
  await start()
  const [id, lamp] = [await savePicture(), await savePicture('Lamp', clean)]
  await rewrite(lamp, { title: 'Zebrafish lamp', addTags: ['zebrafish'] })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Zebrafish board', ids: [lamp], mayCreate: true })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'style', name: 'Zebrafish style', ids: [lamp], mayCreate: true })
  await hide(id)
  const [[board], [style]] = [await engine.boards(), await engine.styles()]
  await engine.update(lamp, { title: 'Plan for spring', tags: ['spring'] })
  await engine.renameBoard(board.id, 'Garden')
  await engine.updateStyle(style.id, { name: 'Quiet' })
  const names = async () => [(await engine.get(lamp))!.title, (await engine.boards())[0].name, (await engine.styles())[0].name]
  const waiting = () => [lamp, board.id, style.id].map((owner) => engine.takenOff(owner).filter(({ kind }) => kind !== 'tags'))
  const [old, typed] = [['Zebrafish lamp', 'Zebrafish board', 'Zebrafish style'], ['Plan for spring', 'Garden', 'Quiet']]

  expect(waiting().map(([{ id: takenId }]) => engine.putBackTaken(takenId))).toEqual(typed)
  expect(await names()).toEqual(old)
  expect(waiting().map((list) => list.map(({ words, isReplaced }) => [...words, isReplaced]))).toEqual(typed.map((name) => [[name, true]]))
  expect(JSON.stringify([await engine.getShared(lamp), await engine.boards(), await engine.stylesForAgents()])).not.toMatch(/plan for spring|garden|quiet/i)
  const [tags] = engine.takenOff(lamp).filter(({ kind }) => kind === 'tags')
  expect(engine.putBackTaken(tags.id)).toBe('')
  expect((await engine.get(lamp))!.tags).toEqual(expect.arrayContaining(['spring', 'zebrafish']))

  engine.closeHideNotice(id)
  await restart()
  expect(waiting().map(([{ id: takenId }]) => engine.putBackTaken(takenId))).toEqual(old)
  expect(await names()).toEqual(typed)
  for (const [{ id: takenId }] of waiting()) engine.deleteTaken(takenId)
  expect(counted('taken_words')).toBe(0)
})

test('a tag added or taken off changes only that tag, also right after others are put back', async () => {
  await start()
  const [id, lamp] = [await savePicture(), await savePicture('Lamp', clean)]
  await engine.update(lamp, { tags: ['work', 'garden'] })
  await rewrite(lamp, { addTags: ['zebrafish'] })
  await hide(id)
  const [waiting] = engine.takenOff(lamp)
  engine.putBackTaken(waiting.id)
  await engine.update(lamp, { tagChange: { remove: ['garden'] } })
  expect((await engine.update(lamp, { tagChange: { add: ['Spring', 'work'] } })).tags).toEqual(['work', 'zebrafish', 'spring'])
  await hide(await savePicture())
  expect((await engine.get(lamp))!.tags).toEqual(['work', 'zebrafish', 'spring'])
})

test('on the hidden picture itself a typed title waits beside the notice, one by AI just goes', async () => {
  await start()
  const [typed, untouched] = [await savePicture(), await savePicture()]
  for (const id of [typed, untouched]) {
    await engine.update(id, { title: 'Zebrafish invoice, paid' })
    await hide(id)
    engine.finishMarking(id)
    await settled(engine, id)
  }
  await engine.update(typed, { title: 'Letter' })
  expect((await putBackAll(typed)).title).toBe('Zebrafish invoice, paid')
  expect(engine.takenOff(typed)).toMatchObject([{ kind: 'title', words: ['Letter'], isReplaced: true }])
  expect((await putBackAll(untouched)).title).toBe('Zebrafish invoice, paid')
  expect(engine.takenOff(untouched)).toEqual([])
  engine.closeHideNotice(typed)
  expect(engine.takenOff(typed)).toMatchObject([{ words: ['Letter'] }])
})

test('of several titles that wait on one thing each stays until the person deletes it', async () => {
  await start()
  const [one, two, lamp] = [await savePicture(), await savePicture(), await savePicture('Lamp', clean)]
  await rewrite(lamp, { title: 'Zebrafish lamp' })
  await hide(one)
  await rewrite(lamp, { title: 'The zebrafish again' })
  await hide(two)
  await engine.update(lamp, { title: 'Mine' })
  const all = ['Mine', 'The zebrafish again', 'Zebrafish lamp']
  for (let round = 0; round < 4; round++) {
    const waiting = engine.takenOff(lamp)
    expect([(await engine.get(lamp))!.title, ...waiting.map(({ words }) => words[0])].sort()).toEqual(all)
    engine.putBackTaken(waiting[0].id)
  }
})
