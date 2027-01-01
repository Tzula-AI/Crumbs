import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Mark } from '@shared/marks'
import type { ComponentDetails } from '@shared/types'
import { LibraryDesk } from '../../src/main/connect/agent-desk'
import type { Engine, EngineOptions } from '../../src/main/engine/contract'
import { AgentPost } from '../../src/main/send-to-agent'
import { FakeReader } from './fake-reader'
import { eventually, exampleAi, fakeAi, fakePng, settled, testSpace, titles, withoutHiding, withoutTakenWords, type FakeAi, type TestSpace } from './helpers'

const secretWord = /zebrafish/i
const secretColor = /#ff0000|\bred\b/i
const open = fakePng(40, 30, [[255, 0, 0], [255, 0, 0], [20, 60, 220]])
const covered = fakePng(40, 30, [[0, 0, 0], [0, 0, 0], [20, 60, 220]])
const coveredMore = fakePng(40, 30, [[0, 0, 0], [0, 0, 0], [0, 0, 0]])
const clean = fakePng(40, 30, [[90, 200, 90]])
const block = (x = 4, id = 'h'): Mark => ({ id, color: 'black', kind: 'hide', area: { x, y: 5, width: 12, height: 9 } })
const arrow: Mark = { id: 'a', color: 'blue', kind: 'arrow', from: { x: 1, y: 2 }, to: { x: 30, y: 20 }, line: 2, head: 12 }
const card: ComponentDetails = { name: 'Zebrafish card', html: '<b>zebrafish</b>', css: '.zebrafish{}', svg: '', fonts: [{ family: 'Zebrafish Sans', weight: '400', sizePx: 12 }], spacing: [] } as unknown as ComponentDetails

const told = (content: unknown) => (JSON.stringify(content).includes(Buffer.from(open).toString('base64'))
  ? { title: 'Zebrafish invoice', summary: 'A zebrafish on a red page.', tags: ['zebrafish', 'red'], readable_text: 'ZEBRAFISH 42' }
  : { title: 'Plain page', summary: 'A page with a covered part.', tags: ['page'], readable_text: 'Total' })

let space: TestSpace
let engine: Engine
let ai: FakeAi
let reader: FakeReader
beforeEach(async () => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  ai = fakeAi(told)
  reader = new FakeReader()
  reader.words = (bytes) => (Buffer.from(bytes).equals(open) ? 'zebrafish money' : 'total')
  space = testSpace({ localReader: reader })
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const start = async (overrides: Partial<EngineOptions> = {}) => (engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch, ...overrides }))
const hide = (id: string, marks: Mark[] = [block()], revision = 0, picture: Uint8Array | null = marks.length ? covered : null, page = 0) =>
  engine.saveMarkup(id, page, { revision, marks, picture })
const savePicture = async (title?: string, bytes = open) => {
  const { id } = await engine.save({ kind: 'image', bytes, title })
  await settled(engine, id)
  return id
}
const allRead = () => eventually(async () => !(await engine.localSearchStatus()).itemsLeft)
const restart = async () => {
  await engine.close()
  return start()
}

function everythingStored(): string {
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'), { readOnly: true })
  const tables = ['items', 'picture_texts', 'views', 'index_work', 'agent_changes', 'styles', 'style_suggestions', 'chat_messages']
  const rows = tables.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all().map((row) => ({ ...row, component: '', hide_notice: '', text: table === 'chat_messages' ? '' : row.text }))])
  db.close()
  return JSON.stringify(rows)
}

const taken = async (id: string) => (await engine.get(id))!.hideNotice!.taken.map(({ kind, words }) => [kind, ...words])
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

async function everyWayOut(id: string): Promise<{ words: string; files: Buffer[] }> {
  const copied: string[] = []
  const folder = join(space.dir, 'sent')
  const post = new AgentPost({ engine, folder, isInstalled: () => false, open: async () => undefined, copy: (text) => copied.push(text) })
  await post.send('copy', [id])
  const [pack] = readdirSync(folder).sort((one, other) => Number(copied.at(-1)!.includes(other)) - Number(copied.at(-1)!.includes(one)))
  const sent = readdirSync(join(folder, pack))
  const desk = new LibraryDesk({ engine, smallPicture: async () => ({ bytes: readFileSync(engine.mediaFile('item', id)!.path), mime: 'image/png' }) })
  await engine.updateSettings({ agentAccess: 'read' })
  const answers = await Promise.all([desk.call('get', { id }, 'Codex'), desk.call('find', { query: 'zebrafish' }, 'Codex'), desk.call('find', {}, 'Codex'), desk.call('describe_style', { query: 'page' }, 'Codex')])
  const files = sent.filter((name) => name.endsWith('.png')).map((name) => readFileSync(join(folder, pack, name)))
  const words = JSON.stringify([
    sent, readFileSync(join(folder, pack, 'crumbs.md'), 'utf8'), answers.map(({ content }) => content.filter(({ type }) => type === 'text')),
    await engine.getShared(id), await engine.findShared({}), await engine.stylesForAgents()
  ])
  return { words, files: [...files, readFileSync(engine.mediaFile('item', id)!.path)] }
}

test('hiding a part takes its word, colour and picture out of every way out', async () => {
  await start()
  await engine.turnOnLocalSearch()
  const { id } = await engine.save({ kind: 'component', bytes: open, component: card })
  await settled(engine, id)
  await allRead()
  const before = await everyWayOut(id)
  expect(before.words).toMatch(secretWord)
  expect(before.words).toMatch(secretColor)
  expect(before.words).toContain('<b>zebrafish</b>')
  expect(before.files.every((file) => file.equals(open))).toBe(true)
  expect(everythingStored()).toMatch(secretWord)

  ai.requests.length = 0
  reader.passages.length = 0
  await hide(id)
  expect(everythingStored()).not.toMatch(secretWord)
  await settled(engine, id)
  await allRead()
  const after = await everyWayOut(id)
  expect(after.words).not.toMatch(secretWord)
  expect(after.words).not.toMatch(secretColor)
  expect(after.files.every((file) => file.equals(covered))).toBe(true)
  expect(JSON.stringify(ai.requests)).not.toMatch(secretWord)
  expect(JSON.stringify([ai.requests, [...reader.passages]])).not.toContain(Buffer.from(open).toString('base64'))
  expect(reader.passages.join()).not.toMatch(secretWord)
  expect(await titles(engine.query({ text: 'zebrafish' }))).toEqual([])
  expect(await engine.get(id)).toMatchObject({ title: 'Plain page', aiSummary: 'A page with a covered part.', tags: ['page'], component: null, hidesPart: true, readableText: 'Total' })

  await restart()
  expect((await everyWayOut(id)).words).not.toMatch(secretWord)
  expect(readFileSync(engine.originalPicture(id, 0)!.path)).toEqual(Buffer.from(open))
  expect(await engine.findSame(open)).toEqual({ id, isBinned: false })
})

test('taking the block away brings the picture and the code back', async () => {
  await start()
  const { id } = await engine.save({ kind: 'component', bytes: open, component: card })
  await hide(id)
  expect((await settled(engine, id)).component).toBeNull()
  expect(await hide(id, [], 1)).toEqual({ revision: 2, hasChangedHidden: true })
  const item = await settled(engine, id)
  expect(item).toMatchObject({ hidesPart: false, title: 'Zebrafish invoice', component: { name: 'Zebrafish card' } })
  expect(item.colorsByDominance.join()).toMatch(secretColor)
})

test('only a change of the hidden areas makes Crumbs read a picture again', async () => {
  await start()
  const id = await savePicture()
  await hide(id)
  await settled(engine, id)
  const asked = ai.chats.length
  expect(await hide(id, [block(), arrow], 1)).toMatchObject({ hasChangedHidden: false })
  expect((await engine.get(id))!.ai).toBe('ready')
  expect(await hide(id, [arrow, block(5)], 2)).toMatchObject({ hasChangedHidden: true })
  await settled(engine, id)
  expect(ai.chats).toHaveLength(asked + 1)
})

test.each(['describes', 'embeds'])('an answer that comes late, when AI %s the old picture, is thrown away', async (what) => {
  const late = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  let isFirst = true
  const wait = async () => {
    if (!isFirst) return
    isFirst = false
    asked.resolve()
    await late.promise
  }
  ai = fakeAi(async (content) => {
    const answer = told(content)
    if (what === 'describes') await wait()
    return answer
  }, async () => {
    if (what === 'embeds') await wait()
    return [1, 0]
  })
  await start()
  const { id } = await engine.save({ kind: 'image', bytes: open })
  await asked.promise
  await hide(id)
  late.resolve()
  const item = await settled(engine, id)
  await eventually(() => ai.embedded.some((words) => words.startsWith('Plain page')))
  expect(item).toMatchObject({ title: 'Plain page', tags: ['page'] })
  expect(everythingStored()).not.toMatch(secretWord)
  expect(ai.embedded.filter((words) => words.match(secretWord))).toHaveLength(what === 'embeds' ? 1 : 0)
})

test('hiding stops what AI is doing with the picture', async () => {
  const signals: AbortSignal[] = []
  await start({
    fetch: (url, init) => {
      signals.push(init!.signal!)
      if (signals.length > 1) return ai.fetch(url, init)
      const { promise, reject } = Promise.withResolvers<Response>()
      init!.signal!.addEventListener('abort', () => reject(new Error('stopped')))
      return promise
    }
  })
  const { id } = await engine.save({ kind: 'image', bytes: open })
  await eventually(() => signals.length === 1)
  await hide(id)
  expect(signals[0].aborted).toBe(true)
  expect(await settled(engine, id)).toMatchObject({ title: 'Plain page' })
  expect(JSON.stringify(ai.requests)).not.toContain(Buffer.from(open).toString('base64'))
})

test('what was learned from the picture is forgotten at once, before it is read again', async () => {
  await start()
  await engine.turnOnLocalSearch()
  const id = await savePicture()
  await allRead()
  await eventually(() => counted('embeddings') === 1)
  expect([counted('views'), counted('picture_texts')]).toEqual([2, 1])
  const again = Promise.withResolvers<void>()
  reader.beforeReading = () => again.promise
  reader.embedPassages = async () => {
    await again.promise
    return []
  }
  engine.startMarking(id)
  await hide(id)
  expect([counted('views'), counted('picture_texts'), counted('embeddings')]).toEqual([0, 0, 0])
  expect(await engine.get(id)).toMatchObject({ title: 'Picture', aiSummary: '', readableText: '', tags: [] })
  again.resolve()
})

test.each([
  ['readWords', 'picture_texts'], ['lookAt', "views WHERE space = 'fake/1' AND part = 0"], ['lookAtParts', "views WHERE space = 'fake/1' AND part > 0"], ['embedPassages', "views WHERE space = 'fake-text/1'"]
] as const)('what %s found in the old picture is thrown away when it comes late', async (method, kept) => {
  const [late, asked, again, askedAgain] = Array.from({ length: 4 }, () => Promise.withResolvers<void>())
  const real = reader[method].bind(reader) as (given: unknown) => Promise<unknown>
  const given: unknown[] = []
  reader[method] = (async (value: unknown) => {
    given.push(value)
    const found = await real(value)
    const [reached, mayGoOn] = given.length === 1 ? [asked, late] : [askedAgain, again]
    reached.resolve()
    await mayGoOn.promise
    return found
  }) as never
  reader.partsOf = () => [{ area: { x: 0, y: 0, width: 9, height: 9 }, vector: Float32Array.of(1, 0, 0) }]
  engine = await space.open()
  await engine.turnOnLocalSearch()
  const { id } = await engine.save({ kind: 'image', bytes: open, note: 'Keep' })
  await asked.promise
  await hide(id)
  late.resolve()
  await askedAgain.promise
  expect(counted(kept)).toBe(0)
  expect((await engine.get(id))!.readableText).not.toMatch(secretWord)
  again.resolve()
  await allRead()
  expect(counted(kept)).toBe(1)
  if (method !== 'embedPassages') expect(Buffer.from(given[1] as Uint8Array)).toEqual(Buffer.from(covered))
  expect(everythingStored()).not.toMatch(secretWord)
})

test('hiding on one picture forgets its words and keeps those of the others', async () => {
  engine = await space.open()
  await engine.turnOnLocalSearch()
  reader.words = (bytes) => ({ [Buffer.from(open).toString()]: 'zebrafish', [Buffer.from(clean).toString()]: 'garden' })[Buffer.from(bytes).toString()] ?? 'total'
  const { id } = await engine.save({ kind: 'image', bytes: clean })
  await engine.addPages(id, [open])
  await allRead()
  expect((await engine.get(id))!.readableText).toBe('garden\n\nzebrafish')
  const colors = (await engine.get(id))!.colorsByDominance
  reader.passages.length = 0
  await hide(id, [block()], 0, covered, 1)
  expect(await engine.get(id)).toMatchObject({ readableText: 'garden', hidesPart: true, colorsByDominance: colors })
  expect(await titles(engine.query({ text: 'zebrafish' }))).toEqual([])
  await allRead()
  expect((await engine.get(id))!.readableText).toBe('garden\n\ntotal')
  expect(reader.passages.join()).not.toMatch(secretWord)
  expect(everythingStored()).not.toMatch(secretWord)
})

test('a private item stays away from AI', async () => {
  await start()
  const { id } = await engine.save({ kind: 'image', bytes: open, isPrivate: true })
  await hide(id)
  expect(await engine.get(id)).toMatchObject({ ai: 'off', isPrivate: true })
  await savePicture('Other')
  expect(JSON.stringify(ai.chats)).not.toContain(Buffer.from(covered).toString('base64'))
})

const rewrite = (id: string, change: { title?: string; note?: string; addTags?: string[] }) =>
  engine.changeForAgent('Codex', { do: 'edit', ids: [id], addTags: [], removeTags: [], ...change })
const hideQuietly = async (id: string) => {
  engine.startMarking(id)
  await hide(id)
  return (await engine.get(id))!
}

const hideAgain = async (id: string) => {
  engine.startMarking(id)
  await hide(id, [block(7)], (await engine.markup(id, 0)).revision)
  return (await engine.get(id))!
}

test('words the person wrote stay, words an agent wrote go and can not be undone back', async () => {
  await start()
  const [own, agents] = [await savePicture(), await savePicture()]
  await engine.update(own, { title: 'My own title', tags: ['mine'], note: 'My note' })
  const change = await rewrite(agents, { title: 'The zebrafish page', note: 'Says zebrafish', addTags: ['zebra'] })
  expect(everythingStored()).toMatch(secretWord)
  expect(await hideQuietly(own)).toMatchObject({ title: 'My own title', tags: ['mine'], note: 'My note' })
  expect(await hideQuietly(agents)).toMatchObject({ title: 'Picture', tags: [], note: '' })
  expect(everythingStored()).not.toMatch(secretWord)
  for (const id of [own, agents]) engine.finishMarking(id)
  await expect(engine.undoForAgent(change!.changeId)).rejects.toThrow('no longer be undone')
  expect(await settled(engine, own)).toMatchObject({ title: 'My own title', tags: ['mine', 'page'], note: 'My note' })
  expect((await hideAgain(own)).tags).toEqual(['mine'])
})

test('words an agent wrote go even when its record is gone long ago', async () => {
  await start()
  const [id, other] = [await savePicture(), await savePicture('Other', clean)]
  await rewrite(id, { title: 'Invoice zebrafish', note: 'A zebrafish', addTags: ['zebrafish'] })
  for (let round = 0; round < 201; round++) await rewrite(other, { note: `Round ${round}` })
  expect(counted(`agent_changes WHERE change LIKE '%${id}%'`)).toBe(0)
  expect(await hideQuietly(id)).toMatchObject({ title: 'Picture', note: '', tags: [] })
  expect(everythingStored()).not.toMatch(secretWord)
})

test('of tags by AI and by the person only those of the person stay', async () => {
  await start()
  const id = await savePicture()
  await engine.update(id, { tags: [...(await engine.get(id))!.tags, 'work'] })
  await engine.update(id, { tags: ['red', 'work', 'zebrafish', 'later'] })
  expect((await hideQuietly(id)).tags).toEqual(['work', 'later'])
})

test.each<[string, (id: string) => Promise<unknown>, string[][]]>([
  ['an agent adds a word to a title of the person', async (id) => {
    await engine.update(id, { title: 'Kitchen idea' })
    await rewrite(id, { title: 'Kitchen zebrafish idea' })
  }, [['title', 'Kitchen zebrafish idea']]],
  ['the person corrects a word of AI', (id) => engine.update(id, { title: 'Zebrafishes invoice' }), [['title', 'Zebrafishes invoice']]],
  ['an agent writes over a note of the person', async (id) => {
    await engine.update(id, { note: 'Buy paint' })
    await rewrite(id, { note: 'Buy zebrafish' })
  }, [['note', 'Buy zebrafish']]],
  ['the person adds to a note of an agent', async (id) => {
    await rewrite(id, { note: 'The card says zebrafish' })
    await engine.update(id, { note: 'The card says zebrafish. Call Bo' })
  }, [['note', 'The card says zebrafish. Call Bo']]]
])('words of two writers are taken off and can be put back, also after a restart: %s', async (_, write, expected) => {
  await start()
  const id = await savePicture()
  await write(id)
  const before = (await engine.get(id))!
  await hide(id)
  expect(everythingStored()).not.toMatch(secretWord)
  const out = await everyWayOut(id)
  expect(out.words).not.toMatch(/zebrafish|kitchen|buy|call bo/i)
  await restart()
  await settled(engine, id)
  expect(await taken(id)).toEqual(expected)
  await hideAgain(id)
  expect(await taken(id)).toEqual(expected)
  const back = await putBackAll(id)
  expect(back[expected[0][0] as 'title' | 'note']).toBe(before[expected[0][0] as 'title' | 'note'])
  expect(back.hideNotice).toMatchObject({ taken: [], [expected[0][0]]: expected[0][1] })
  expect(await hideAgain(id)).toMatchObject({ [expected[0][0]]: expected[0][1], hideNotice: { taken: [] } })
})

test('a title the person wrote anew stays, and words that are not wanted back are deleted', async () => {
  await start()
  const [own, mixed] = [await savePicture(), await savePicture()]
  await engine.update(own, { title: 'Letter from Bo' })
  expect(await hideQuietly(own)).toMatchObject({ title: 'Letter from Bo', hideNotice: { title: 'Letter from Bo', taken: [] } })
  await engine.update(mixed, { title: 'Zebrafish invoice from Bo' })
  await hide(mixed)
  expect(counted("taken_words WHERE words LIKE '%invoice from Bo%'")).toBe(1)
  await engine.update(mixed, { note: 'Mine' })
  engine.closeHideNotice(mixed)
  expect(counted('taken_words')).toBe(0)
  expect(await engine.get(mixed)).toMatchObject({ note: 'Mine', hideNotice: null })
})

test('a note put back goes before what the person wrote since', async () => {
  await start()
  const id = await savePicture()
  await rewrite(id, { note: 'A zebrafish' })
  await engine.update(id, { note: 'A zebrafish for Bo' })
  await hide(id)
  await engine.update(id, { note: 'Later' })
  expect((await putBackAll(id)).note).toBe('A zebrafish for Bo\n\nLater')
})

test('words chat or an agent wrote on other items go from there and can be put back, and words the person typed there are told', async () => {
  await start()
  const [id, noted, tagged, typed, plain] = [await savePicture(), await savePicture('Lamp', clean), await savePicture('Chair', clean), await savePicture('Rug', clean), await savePicture(undefined, clean)]
  await rewrite(noted, { note: 'Goes with the zebrafish' })
  await rewrite(tagged, { title: 'Zebrafish chair', addTags: ['zebrafish', 'oak'] })
  await engine.update(typed, { note: 'My zebrafish note' })
  await rewrite(plain, { note: 'An oak lamp' })
  await hide(id)
  const notice = (await engine.get(id))!.hideNotice!
  expect(notice.taken.map(({ kind, words, ownerId }) => [ownerId, kind, ...words])).toEqual([
    [noted, 'note', 'Goes with the zebrafish'], [tagged, 'title', 'Zebrafish chair'], [tagged, 'tags', 'zebrafish']
  ])
  expect(notice.taken[0].ownerName).toBe('Lamp')
  expect(notice.items).toEqual([{ id: typed, title: 'Rug' }])
  expect(JSON.stringify([await engine.getShared(noted), await engine.getShared(tagged), await engine.getShared(id)])).not.toMatch(secretWord)
  expect(counted("shared_words WHERE shared_words MATCH 'zebrafish'")).toBe(1)
  expect(await engine.get(typed)).toMatchObject({ title: 'Rug', note: 'My zebrafish note' })
  expect((await engine.get(plain))!.note).toBe('An oak lamp')
  await settled(engine, tagged)
  expect((await engine.get(tagged))!.title).toBe('Plain page')
  await restart()
  await putBackAll(id)
  expect((await engine.get(noted))!.note).toBe('Goes with the zebrafish')
  expect(await engine.get(tagged)).toMatchObject({ title: 'Zebrafish chair', tags: expect.arrayContaining(['zebrafish', 'oak']) })
})

test('a word many other pictures show tells nothing, so words on other items with it stay', async () => {
  await start()
  const id = await savePicture()
  const others = []
  for (let index = 0; index < 5; index++) others.push(await savePicture(`Other ${index}`, clean))
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.prepare("UPDATE items SET summary = 'A red page' WHERE seq > 1").run()
  db.close()
  for (const other of others) await rewrite(other, { note: 'A red one' })
  await rewrite(others[0], { note: 'A red zebrafish' })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Red things', ids: [others[1]], mayCreate: true })
  await hide(id)
  expect(await taken(id)).toEqual([['note', 'A red zebrafish']])
  expect((await engine.get(others[1]))!.note).toBe('A red one')
  expect((await engine.boards())[0].name).toBe('Red things')
  expect((await engine.get(id))!.hideNotice!.left).toEqual({ words: [], places: 0, isPending: true })
  engine.finishMarking(id)
  await settled(engine, id)
  expect((await engine.get(id))!.hideNotice!.left).toEqual({ words: ['red'], places: 5, isPending: false })
})

test('words that only start the same as a hidden word do not make it common', async () => {
  await start()
  const id = await savePicture()
  const others = []
  for (let index = 0; index < 6; index++) others.push(await savePicture(`Other ${index}`, clean))
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.prepare("UPDATE items SET summary = 'A zebra' WHERE seq > 1").run()
  db.close()
  for (const other of others) await rewrite(other, { note: 'A zebra' })
  await rewrite(others[0], { note: 'With a zebrafish' })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Zebrafish board', ids: [others[1]], mayCreate: true })
  await hide(id)
  expect(await taken(id)).toEqual([['board', 'Zebrafish board'], ['note', 'With a zebrafish']])
  expect((await engine.get(others[2]))!.note).toBe('A zebra')
})

test('the person is told when Crumbs never read the picture, for each picture on its own', async () => {
  await start({ localReader: undefined, privateAi: undefined, fetch: undefined })
  const { id } = await engine.save({ kind: 'image', bytes: open })
  await engine.createBoard('Kitchen', [id])
  await hide(id)
  expect((await engine.get(id))!.hideNotice).toMatchObject({ isUnread: true, groups: [{ name: 'Kitchen' }] })
  await restart()
  const read = await savePicture(undefined, clean)
  await hide(read)
  expect((await engine.get(read))!.hideNotice!.isUnread).toBe(false)
  await hide(read, [block(7)], 1)
  expect((await engine.get(read))!.hideNotice!.isUnread).toBe(false)
  await engine.addPages(read, [open])
  await hide(read, [block()], 0, covered, 1)
  expect((await engine.get(read))!.hideNotice!.isUnread).toBe(true)
})

test('the notice is the same after a restart, with the boards the person put the picture on', async () => {
  await start()
  const id = await savePicture()
  await engine.createBoard('My own board', [id])
  await rewrite(id, { note: 'A zebrafish' })
  await engine.update(id, { note: 'A zebrafish for Bo' })
  await hide(id)
  engine.finishMarking(id)
  await settled(engine, id)
  const before = (await engine.get(id))!.hideNotice
  await restart()
  expect((await engine.get(id))!.hideNotice).toEqual(before)
  expect(before!.groups.map(({ name }) => name)).toEqual(['My own board'])
})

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
  expect(everythingStored()).not.toMatch(secretWord)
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

test('words that are still to be seen in the covered picture are not named as common ones', async () => {
  await start()
  const id = await savePicture()
  const others = []
  for (let index = 0; index < 5; index++) others.push(await savePicture(`Other ${index}`, clean))
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.prepare("UPDATE items SET summary = 'A red page with a total and money' WHERE seq > 1").run()
  db.prepare("UPDATE items SET readable_text = 'total money' WHERE seq = 1").run()
  db.close()
  for (const other of others) await rewrite(other, { note: 'The total' })
  await rewrite(others[0], { note: 'The total is red' })
  await hide(id)
  engine.finishMarking(id)
  await settled(engine, id)
  expect((await engine.get(id))!.hideNotice!.left).toEqual({ words: ['red'], places: 1, isPending: false })
})

test('a comment on the picture stays, and a link is told when its address has a hidden word', async () => {
  await start()
  const [told, other] = [
    await engine.save({ kind: 'image', bytes: open, pageUrl: 'https://example.com/zebrafish' }), await engine.save({ kind: 'image', bytes: open, pageUrl: 'https://example.com/shop' })
  ]
  for (const { id } of [told, other]) await settled(engine, id)
  await hide(other.id)
  expect((await engine.get(other.id))!.hideNotice!.link).toBe('')
  await hide(told.id, [block(), { id: 'c', color: 'red', kind: 'comment', at: { x: 2, y: 2 }, text: 'See zebrafish', size: 4 }])
  expect(await engine.get(told.id)).toMatchObject({ comments: [{ text: 'See zebrafish' }], hideNotice: { link: 'https://example.com/zebrafish' } })
})

test('words that wait for an answer stay when the block is taken away', async () => {
  await start()
  const id = await savePicture()
  await engine.update(id, { title: 'Zebrafish invoice from Bo' })
  await hide(id)
  await hide(id, [], 1)
  expect(await taken(id)).toEqual([['title', 'Zebrafish invoice from Bo']])
  expect((await putBackAll(id)).title).toBe('Zebrafish invoice from Bo')
})

test('names an agent gave to boards and styles become plain ones, and nothing else about them changes', async () => {
  await start()
  const [id, other] = [await savePicture(), await savePicture('Other', clean)]
  for (const kind of ['board', 'style'] as const) {
    await engine.changeForAgent('Codex', { do: 'add', kind, name: `Zebrafish ${kind}`, ids: [id, other], mayCreate: true })
    await engine.changeForAgent('Codex', { do: 'add', kind, name: `Left zebrafish ${kind}`, ids: [id, other], mayCreate: true })
  }
  const own = await engine.createBoard('Desk', [id])
  const renamed = await engine.createBoard('Work', [id])
  const change = await engine.changeForAgent('Codex', { do: 'rename', kind: 'board', name: renamed.id, newName: 'Zebrafish work' })
  await engine.undoForAgent(change!.changeId)
  const before = await engine.boards()
  const left = before.find(({ name }) => name.startsWith('Left'))!
  await engine.removeFromBoard(left.id, [id])
  await hideQuietly(id)
  const after = await engine.boards()
  expect(after.map(({ name }) => name)).toEqual(['Board', 'Board 2', 'Desk', 'Work'])
  expect(after.map((board) => [board.id, board.count])).toEqual(before.map((board) => [board.id, board.id === left.id ? 1 : board.count]))
  expect((await engine.styles()).map(({ name, count }) => [name, count])).toEqual([['Style', 2], ['Style 2', 2]])
  expect(everythingStored()).not.toMatch(secretWord)
  expect((await engine.get(id))!.hideNotice!.groups.map(({ name }) => name)).toEqual(['Desk', 'Work'])
  expect(await taken(id)).toEqual([['board', 'Zebrafish board'], ['board', 'Left zebrafish board'], ['style', 'Zebrafish style'], ['style', 'Left zebrafish style']])
  await hideAgain(id)
  expect((await engine.boards()).map(({ name }) => name)).toEqual(['Board', 'Board 2', 'Desk', 'Work'])
  await putBackAll(id)
  expect((await engine.boards()).map(({ name }) => name)).toEqual(['Zebrafish board', 'Left zebrafish board', 'Desk', 'Work'])
  expect(own.id).toBe(before[2].id)
})

test('names made from the picture go from groups it was never on, and names the person typed stay and are told', async () => {
  await start()
  const [id, other] = [await savePicture(), await savePicture('Other', clean)]
  await engine.createBoard('Plans', [other])
  const typed = await engine.createBoard('Zebrafish of Bo', [other])
  const garden = await engine.createBoard('Garden', [id])
  await engine.changeForAgent('Codex', { do: 'rename', kind: 'board', name: 'Plans', newName: 'Zebrafish plans' })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'For a zebrafish', ids: [other], mayCreate: true })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Zebrafish red', ids: [id], mayCreate: true })
  const renamed = (await engine.boards()).at(-1)!
  await engine.renameBoard(renamed.id, 'Zebrafish red of Bo')
  await engine.changeForAgent('Codex', { do: 'add', kind: 'style', name: 'Zebrafish look', ids: [other], mayCreate: true })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Kitchen', ids: [other], mayCreate: true })
  await hide(id)
  expect((await engine.boards()).map(({ name, count }) => [name, count])).toEqual([['Board', 1], ['Zebrafish of Bo', 1], ['Garden', 1], ['Board 2', 1], ['Zebrafish red of Bo', 1], ['Kitchen', 1]])
  expect((await engine.styles()).map(({ name }) => name)).toEqual(['Style'])
  expect(await taken(id)).toEqual([['board', 'Zebrafish plans'], ['board', 'For a zebrafish'], ['style', 'Zebrafish look']])
  await hideAgain(id)
  expect((await engine.get(id))!.hideNotice!.groups).toEqual([{ kind: 'board', id: typed.id, name: 'Zebrafish of Bo' }, { kind: 'board', id: garden.id, name: 'Garden' }, { kind: 'board', id: renamed.id, name: 'Zebrafish red of Bo' }])
  expect(everythingStored()).not.toMatch(/zebrafish plans|for a zebrafish|zebrafish look/i)
})

test('after hiding the person is told which of their words are still shared, until they close it', async () => {
  await start()
  const [plain, worded] = [await savePicture(), await savePicture()]
  expect((await engine.get(plain))!.hideNotice).toBeNull()
  expect((await hideQuietly(plain)).hideNotice).toMatchObject({ title: '', note: '', tags: [], groups: [], link: '', items: [], taken: [] })
  await engine.update(worded, { title: 'My page', note: 'Ask Bo', tags: ['work'] })
  expect((await hideQuietly(worded)).hideNotice).toMatchObject({ title: 'My page', note: 'Ask Bo', tags: ['work'], groups: [], link: '', items: [], taken: [] })
  await restart()
  await engine.update(worded, { tags: [] })
  expect((await engine.get(worded))!.hideNotice).toMatchObject({ title: 'My page', note: 'Ask Bo', tags: [], groups: [], link: '', items: [], taken: [] })
  engine.closeHideNotice(worded)
  expect((await engine.get(worded))!.hideNotice).toBeNull()
  await hide(plain, [], 1)
  expect((await engine.get(plain))!.hideNotice).toBeNull()
})

test('a name made up from the picture goes, a name the person chose stays', async () => {
  await start()
  const id = await savePicture()
  const [made, chosen] = [await engine.createStyle('Zebrafish red', [id]), await engine.createStyle('My look', [id])]
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.prepare(`UPDATE styles SET description = 'Red zebrafish', suggested_name = 'Zebrafish red', suggested_description = 'Red zebrafish', description_ai = 1, named_from = ?`).run(JSON.stringify([id]))
  db.prepare(`UPDATE styles SET name_by = 'ai' WHERE id = ?`).run(made.id)
  db.prepare(`INSERT INTO style_suggestions (id, name, description, item_seqs, look, state, offered_at) SELECT 'offer', 'Zebrafish red', 'Red', json_array(seq), ?, 'open', 1 FROM items`)
    .run(JSON.stringify({ tags: [['zebrafish', 1]], colors: ['#ff0000'], namedFrom: [id] }))
  db.close()
  expect(JSON.stringify(await engine.stylesForAgents())).toMatch(secretWord)
  await hide(id)
  expect((await engine.style(made.id))!.name).not.toMatch(secretWord)
  expect((await engine.style(chosen.id))!).toMatchObject({ name: 'My look', description: '' })
  expect(everythingStored()).not.toMatch(secretWord)
  expect(await engine.styleSuggestion()).toBeNull()
})

test('a picture being marked up is kept from AI until that ends, even after a crash', async () => {
  await start()
  const { id } = await engine.saveHeld({ kind: 'image', bytes: open })
  engine.startMarking(id)
  engine.releaseAi(id)
  await savePicture('Other')
  await restart()
  await engine.retryAi((await engine.query({ text: 'other' })).items[0].id)
  await savePicture('Third')
  expect(await engine.get(id)).toMatchObject({ isBeingMarked: true, ai: 'pending' })
  expect(await engine.getShared(id)).toBeNull()
  const asked = ai.chats.length
  await hide(id)
  expect(await engine.get(id)).toMatchObject({ isBeingMarked: true, ai: 'pending' })
  expect(ai.chats).toHaveLength(asked)
  engine.finishMarking(id)
  expect(await settled(engine, id)).toMatchObject({ isBeingMarked: false, title: 'Plain page' })
  expect(JSON.stringify(ai.chats.at(-1))).toContain(Buffer.from(covered).toString('base64'))
  expect(await engine.getShared(id)).toMatchObject({ id })
})

test('a picture AI had read stays away from agents after a crash, until the marks are saved or dropped', async () => {
  await start()
  const [dropped, saved] = [await savePicture(), await savePicture()]
  for (const id of [dropped, saved]) engine.startMarking(id)
  await restart()
  for (const id of [dropped, saved]) {
    expect(await engine.get(id)).toMatchObject({ isBeingMarked: true, ai: 'ready' })
    expect(await engine.getShared(id)).toBeNull()
  }
  expect((await engine.findShared({ text: 'zebrafish' })).items).toEqual([])
  await expect(engine.sendToChat({ text: 'What is it?', itemIds: [saved] })).rejects.toThrow('Finish that first')
  engine.finishMarking(dropped)
  expect((await engine.findShared({ text: 'zebrafish' })).items.map(({ id }) => id)).toEqual([dropped])
  await hide(saved)
  engine.finishMarking(saved)
  expect(await settled(engine, saved)).toMatchObject({ title: 'Plain page', isBeingMarked: false })
})

test('blocks that cover nothing, reach outside or are not painted black are refused', async () => {
  const asked: unknown[][] = []
  let isBlack = true
  engine = await space.open({ isBlackIn: async (...given) => { asked.push(given); return isBlack } })
  const { id } = await engine.save({ kind: 'image', bytes: open })
  const wrong = [{ width: 0 }, { height: 0 }, { x: 1.5 }, { width: 2.5 }, { x: 35 }, { y: 28 }, { x: -1 }, { width: NaN }]
  for (const part of wrong) await expect(hide(id, [{ ...block(), area: { x: 4, y: 5, width: 12, height: 9, ...part } } as Mark]), JSON.stringify(part)).rejects.toThrow('could not be saved')
  await expect(hide(id, [{ ...block(), color: 'red' } as Mark])).rejects.toThrow('could not be saved')
  isBlack = false
  await expect(hide(id)).rejects.toThrow('could not be covered')
  expect(readdirSync(join(space.dir, 'media'))).toEqual([`${id}.png`])
  expect(await engine.get(id)).toMatchObject({ hidesPart: false })
  isBlack = true
  await hide(id, [block(), arrow])
  expect(asked.at(-1)!.slice(0, 2)).toEqual([covered, [{ x: 4, y: 5, width: 12, height: 9 }]])
  expect(asked.at(-1)![2]).not.toEqual([])
})

test('a picture that is covered more while it is handed over goes out only as it is at the end', async () => {
  engine = await space.open()
  await engine.updateSettings({ agentAccess: 'read' })
  const { id } = await engine.save({ kind: 'image', bytes: open, title: 'Page' })
  await hide(id)
  let hasChanged = false
  const desk = new LibraryDesk({
    engine,
    async smallPicture() {
      const bytes = readFileSync(engine.mediaFile('item', id)!.path)
      if (!hasChanged) {
        hasChanged = true
        await hide(id, [block(), block(20, 'more')], 1, coveredMore)
      }
      return { bytes, mime: 'image/png' }
    }
  })
  const { content } = await desk.call('get', { id }, 'Codex')
  const picture = content.find((part) => part.type === 'image') as { data: string }
  expect(Buffer.from(picture.data, 'base64')).toEqual(Buffer.from(coveredMore))
})

test.each([12, 13])('a library from version %i keeps its pictures, marks and words, and can hide a part', async (version) => {
  await start()
  const id = await savePicture()
  await engine.update(id, { note: 'My note' })
  if (version === 13) await engine.saveMarkup(id, 0, { revision: 0, marks: [arrow], picture: clean })
  const before = await engine.get(id)
  await engine.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`${withoutHiding} ${version === 12 ? 'DROP TABLE markups;' : ''} PRAGMA user_version = ${version}`)
  db.close()
  await start()
  expect(await engine.get(id)).toEqual(before)
  expect((await engine.markup(id, 0)).marks).toEqual(version === 13 ? [arrow] : [])
  await hide(id, [block(), arrow], version === 13 ? 1 : 0)
  expect(await settled(engine, id)).toMatchObject({ title: 'Plain page', note: '', hidesPart: true })
  expect(await taken(id)).toEqual([['note', 'My note']])
  expect((await putBackAll(id)).note).toBe('My note')
})

test('a library from 0.1.20 keeps its open notice, and the words that wait in it', async () => {
  await start()
  const [id, lamp] = [await savePicture(), await savePicture('Lamp', clean)]
  const board = await engine.createBoard('Board', [lamp])
  await hide(id)
  engine.finishMarking(id)
  await settled(engine, id)
  await engine.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(withoutTakenWords)
  db.prepare('UPDATE items SET hide_notice = ? WHERE id = ?').run(JSON.stringify({
    taken: [
      { id: 'one', kind: 'title', words: ['Zebrafish of Bo'], ownerId: '' }, { id: 'two', kind: 'note', words: ['A zebrafish'], ownerId: lamp },
      { id: 'three', kind: 'board', words: ['Zebrafish board'], ownerId: board.id }, { id: 'four', kind: 'note', words: ['Gone'], ownerId: 'gone' }
    ],
    groups: [], items: [lamp], hasTellingLink: false, left: { words: ['red', 'covered'], places: 7 }, isUnread: false, readPictures: ['']
  }), id)
  db.exec('PRAGMA user_version = 14')
  db.close()
  await start()
  expect((await engine.get(id))!.hideNotice).toMatchObject({
    items: [{ title: 'Lamp' }], left: { words: ['red'], places: 7 },
    taken: [{ id: 'one', ownerId: id }, { id: 'two', ownerId: lamp, ownerName: 'Lamp' }, { id: 'three', ownerId: board.id }]
  })
  await putBackAll(id)
  expect(await engine.get(id)).toMatchObject({ title: 'Zebrafish of Bo', hideNotice: { taken: [] } })
  expect([(await engine.get(lamp))!.note, (await engine.boards())[0].name]).toEqual(['A zebrafish', 'Zebrafish board'])
})

test('an older library knows what agents wrote from its records, and tells the person about the rest', async () => {
  await start()
  const [written, unknown] = [await savePicture(), await savePicture()]
  await rewrite(written, { title: 'Invoice zebrafish', note: 'A zebrafish' })
  await engine.changeForAgent('Codex', { do: 'add', kind: 'board', name: 'Zebrafish board', ids: [written], mayCreate: true })
  await engine.update(unknown, { title: 'Bo and the page', note: 'Ask Bo', tags: ['red', 'work'] })
  const desk = await engine.createBoard('Desk', [written, unknown])
  const before = [await engine.get(written), await engine.get(unknown), await engine.boards()]
  await engine.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`${withoutHiding} PRAGMA user_version = 13`)
  db.close()
  await start()
  expect([await engine.get(written), await engine.get(unknown), await engine.boards()]).toEqual(before)
  expect(await hideQuietly(written)).toMatchObject({ title: 'Picture', note: '', hideNotice: { title: '', note: '', groups: [{ id: desk.id }] } })
  expect(await taken(written)).toEqual([['title', 'Invoice zebrafish'], ['board', 'Zebrafish board']])
  expect((await engine.boards()).map(({ name }) => name)).toEqual(['Board', 'Desk'])
  expect(await hideQuietly(unknown)).toMatchObject({ title: 'Picture', note: '', tags: [], hideNotice: { groups: [{ name: 'Desk' }] } })
  expect(await taken(unknown)).toEqual([['title', 'Bo and the page'], ['tags', 'red', 'work'], ['note', 'Ask Bo']])
  expect(await putBackAll(unknown)).toMatchObject({ title: 'Bo and the page', note: 'Ask Bo', tags: ['red', 'work'] })
})
