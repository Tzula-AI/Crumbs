import { fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { SaveInput } from '@shared/types'
import type { Engine, PowerSource } from '../../src/main/engine/contract'
import { LibraryDesk } from '../../src/main/connect/agent-desk'
import { FakeReader } from './fake-reader'
import { eventually, exampleAi, fakeAi, fakePng, fullAnswer, settled, soundBytes, testSpace, titles, withoutSounds, type FakeAi, type TestSpace } from './helpers'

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

type Extra = Partial<SaveInput> & { durationMs?: number }
const saveSound = (engine: Engine, content: string, extra: Extra = {}) =>
  engine.save({ kind: 'sound', bytes: soundBytes(content), mime: 'audio/ogg', durationMs: 20_000, waveform: [], source: 'Zen', ...extra } as SaveInput)
const open = (internals = {}) => space.open({}, { localRestShare: 0, ...internals })
const untilRead = (engine: Engine) => eventually(async () => (await engine.localSearchStatus()).itemsLeft === 0)
const rowsOf = <T>(sql: string): T[] => {
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  try {
    return db.prepare(sql).all() as T[]
  } finally {
    db.close()
  }
}
const describing = (title = 'Rain at night') => fakeAi((content) => (String(JSON.stringify(content)).includes('question') ? { answer: 'Nothing.', ids: [] } : { title, summary: 'A sound.', tags: ['night'] }))
const sent = (ai: FakeAi) => JSON.stringify(ai.requests)

test('a sound is found by what it sounds like and by its words, and says when', async () => {
  reader.sounds = (content) => (content.includes('voice') ? { word: 'spoken voice', speech: 'the harbour opens at seven' } : { word: content.includes('rain') ? 'rain' : 'calm piano' })
  const engine = await open()
  const rain = await saveSound(engine, 'rain')
  const voice = await saveSound(engine, 'voice', { title: 'Memo' })
  await saveSound(engine, 'piano')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const { items, reasons } = await fullAnswer(engine, { text: 'rainy' })
  expect(items.map(({ title }) => title)).toEqual(['Rain from Zen'])
  expect(reasons[rain.id]).toContainEqual({ by: 'sound', second: 0 })
  expect(await titles(fullAnswer(engine, { text: 'harbour' }))).toEqual(['Memo'])
  expect(await engine.get(voice.id)).toMatchObject({ readableText: 'the harbour opens at seven', soundWords: ['spoken voice'] })
  expect(await titles(fullAnswer(engine, { text: 'login page' }))).toEqual([])
})

test('a sound with nothing in it or a broken one ends cleanly and does not hold up the others', async () => {
  reader.sounds = (content) => {
    if (content.includes('broken')) throw new Error('This sound could not be read.')
    return content.includes('rain') ? { word: 'rain' } : { moments: [], word: '', speech: '' }
  }
  const engine = await open()
  const quiet = await saveSound(engine, 'silence')
  await saveSound(engine, 'broken')
  await saveSound(engine, 'rain')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(await engine.localSearchStatus()).toMatchObject({ itemsFailed: 1 })
  expect(await engine.get(quiet.id)).toMatchObject({ title: 'Sound', readableText: '', soundWords: [] })
  expect(await titles(fullAnswer(engine, { text: 'rain' }))).toEqual(['Rain from Zen'])
})

test('only a title Crumbs made is replaced, and only when the sound is clear', async () => {
  reader.sounds = (content) => ({ word: content.includes('unclear') ? '' : 'calm piano' })
  const engine = await open()
  const own = await saveSound(engine, 'piano', { title: 'Sound from Zen, my favourite' })
  const page = await saveSound(engine, 'piano', { pageTitle: 'Evening study session' })
  const bare = await saveSound(engine, 'piano', { source: '' })
  const unclear = await saveSound(engine, 'unclear')
  const renamed = await saveSound(engine, 'piano')
  await engine.update(renamed.id, { title: 'Sound', tags: ['mine'] })
  await engine.update(renamed.id, { title: 'Sound from the attic' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const titleOf = async (id: string) => (await engine.get(id))!.title
  expect(await Promise.all([own, page, bare, unclear, renamed].map(({ id }) => titleOf(id)))).toEqual([
    'Sound from Zen, my favourite', 'Evening study session', 'Calm piano', 'Sound', 'Sound from the attic'
  ])
  expect((await engine.get(renamed.id))!.tags).toEqual(['mine'])
})

test('a three hour sound is heard in twenty windows spread over all of it', async () => {
  const engine = await open()
  await saveSound(engine, 'rain', { durationMs: 180 * minute })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  const starts = reader.heard.map(({ from }) => Math.round(from)).sort((one, other) => one - other)
  expect(starts).toHaveLength(20)
  expect(starts[0]).toBe(0)
  expect(starts.at(-1)).toBe(180 * 60 - 30)
  expect(Math.max(...starts.slice(1).map((at, index) => at - starts[index]))).toBeLessThan(600)
})

test('an unknown length is measured, and the rest of the sound follows', async () => {
  reader.lengthMs = 70_000
  const engine = await open()
  const { id } = await engine.save({ kind: 'file', bytes: soundBytes('rain'), name: 'field.ogg', mime: 'audio/ogg' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect(reader.heard.map(({ from, seconds }) => [Math.round(from), Math.round(seconds)])).toEqual([[0, 23], [23, 23], [47, 23]])
  expect(await engine.get(id)).toMatchObject({ title: 'field.ogg', durationMs: 70_000, soundWords: ['rain'] })
})

test('hearing that is killed goes on with the window it was at', async () => {
  const child = fork(join(import.meta.dirname, 'killed-while-reading.mjs'), [space.dir, 'sound'], { stdio: 'ignore' })
  expect((await once(child, 'message'))[0]).toBe('reading')
  child.kill('SIGKILL')
  await once(child, 'exit')
  expect(rowsOf(`SELECT count(*) AS count FROM sound_parts`)).toEqual([{ count: 2 }])
  const engine = await open()
  await untilRead(engine)
  expect(reader.heard.map(({ from }) => from)).toEqual([60, 90, 120])
  expect(await titles(fullAnswer(engine, { text: 'rain' }))).toEqual(['Rain from Zen'])
}, 20_000)

test('what was heard in a private sound never leaves, also after it was shared for a while', async () => {
  reader.sounds = (content) => ({ word: 'spoken voice', speech: content.includes('secret') ? 'hush the vault code' : 'open words' })
  const ai = describing()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  const secret = await saveSound(engine, 'voice secret', { isPrivate: true })
  const shared = await saveSound(engine, 'voice open')
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  await settled(engine, shared.id)
  await engine.ask('Which question did they answer?')
  await engine.similar(shared.id)
  const { id: chatId } = await engine.sendToChat({ text: 'Find what was said' })
  await eventually(async () => ['done', 'failed'].includes((await engine.chat(chatId))!.messages.at(-1)!.state))
  expect(sent(ai)).toContain('open words')
  expect(sent(ai)).not.toMatch(/hush|vault/)
  await engine.updateSettings({ agentAccess: 'read' })
  const desk = new LibraryDesk({ engine, save: async () => shared, smallPicture: async () => null })
  const found = await desk.call('find', { query: 'vault code' }, 'test')
  expect(JSON.stringify(found)).not.toMatch(/hush|vault/)
  expect((await desk.call('get', { id: secret.id }, 'test').catch((error: Error) => error)) instanceof Error).toBe(true)
  expect(JSON.stringify(await desk.call('get', { id: shared.id }, 'test'))).toMatch(/spoken voice[\s\S]*open words/)
  expect(rowsOf(`SELECT rowid FROM shared_words WHERE shared_words MATCH 'hush'`)).toEqual([])
  expect(await titles(fullAnswer(engine, { text: 'vault' }))).toHaveLength(1)
})

test('the AI service waits for a new sound to be heard and gets the words once', async () => {
  reader.sounds = () => ({ word: 'rain', speech: 'close the window' })
  const gate = Promise.withResolvers<void>()
  const ai = describing()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  await engine.turnOnLocalSearch()
  reader.beforeHearing = () => gate.promise
  const { id } = await saveSound(engine, 'rain')
  await eventually(() => reader.heard.length === 1)
  expect(ai.chats).toHaveLength(0)
  gate.resolve()
  expect(await settled(engine, id)).toMatchObject({ title: 'Rain at night', tags: ['night'] })
  expect(ai.chats).toHaveLength(1)
  expect(JSON.stringify(ai.chats[0].content)).toMatch(/sounds_like.*rain.*spoken_words.*close the window/)
})

test('a sound described before is described again with what was heard, and the words of the person stay', async () => {
  reader.sounds = () => ({ word: 'rain' })
  let title = 'Sound from Zen, 60 seconds'
  const ai = fakeAi(() => ({ title, summary: 'S', tags: ['auto'] }))
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  const automatic = await saveSound(engine, 'rain')
  const owned = await saveSound(engine, 'rain', { title: 'Tin roof' })
  for (const { id } of [automatic, owned]) await settled(engine, id)
  await engine.update(owned.id, { tags: ['mine'] })
  title = 'Rain on metal'
  await engine.turnOnLocalSearch()
  await eventually(async () => (await engine.get(automatic.id))!.title === 'Rain on metal')
  await eventually(() => ai.chats.length === 4)
  expect(await settled(engine, owned.id)).toMatchObject({ title: 'Tin roof', tags: ['mine'] })
})

test('a failed sound does not keep the AI service waiting', async () => {
  reader.sounds = () => {
    throw new Error('This sound could not be read.')
  }
  const ai = describing('Named')
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch }, { localRestShare: 0 })
  await engine.turnOnLocalSearch()
  const { id } = await saveSound(engine, 'broken')
  expect(await settled(engine, id)).toMatchObject({ title: 'Named' })
})

test('sounds that sound alike are similar, and a video keeps its look when its sound is heard', async () => {
  const engine = await open()
  const one = await saveSound(engine, 'rain one', { title: 'One' })
  await saveSound(engine, 'rain two', { title: 'Two' })
  await saveSound(engine, 'piano', { title: 'Keys' })
  const poster = fakePng(40, 30, [[200, 90, 40]])
  const video = await engine.save({ kind: 'video', bytes: soundBytes('rain film'), mime: 'video/ogg', poster, durationMs: 20_000, width: 40, height: 30, title: 'Film' })
  await engine.turnOnLocalSearch()
  await untilRead(engine)
  expect((await engine.similar(one.id)).map(({ title }) => title).sort()).toEqual(['Film', 'Two'])
  expect((await titles(fullAnswer(engine, { text: 'rain' }))).sort()).toEqual(['Film', 'One', 'Two'])
  expect(await titles(fullAnswer(engine, { text: 'pet' }))).toEqual(['Film'])
  await engine.moveToBin([video.id])
  await engine.deleteForever([video.id])
  expect(rowsOf(`SELECT count(*) AS count FROM sound_parts`)).toEqual([{ count: 3 }])
})

test('on battery old sounds wait and the AI service does not wait for them', async () => {
  let now = Date.UTC(2026, 0, 1)
  const power: PowerSource = { isOnBattery: () => true, whenChanged: () => undefined }
  const ai = describing('Named')
  const engine = await space.open({ power, privateAi: exampleAi, fetch: ai.fetch }, { now: () => now, localRestShare: 0 })
  await engine.updateSettings({ aiEnabled: false })
  const old = await saveSound(engine, 'rain')
  now += 60 * minute
  await engine.turnOnLocalSearch()
  await engine.updateSettings({ aiEnabled: true })
  expect(await settled(engine, old.id)).toMatchObject({ title: 'Named', soundWords: [] })
  expect(reader.heard).toEqual([])
  expect(await engine.localSearchStatus()).toMatchObject({ waitsForPower: true })
})

test('a 0.1.8 library with the models it had gets only the new ones and hears its old sounds', async () => {
  const before = await space.open({ localReader: undefined })
  const { id } = await saveSound(before, 'rain')
  await before.save({ kind: 'text', text: 'Garden plan' })
  await before.updateSettings({ theme: 'dark' })
  await before.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`
    ${withoutSounds}
    UPDATE settings SET value = json_set(value, '$.wantsLocalSearch', json('true')) WHERE name = 'preferences';
    PRAGMA user_version = 10;
  `)
  db.close()
  reader.has = 'text'
  const download = Promise.withResolvers<void>()
  reader.installation = () => download.promise
  const engine = await open()
  await eventually(async () => (await engine.localSearchStatus()).itemsLeft === 0)
  expect(await engine.localSearchStatus()).toMatchObject({ state: 'on', receivedBytes: 0 })
  expect(await titles(fullAnswer(engine, { text: 'tomato' }))).toEqual(['Garden plan'])
  expect(reader.heard).toEqual([])
  download.resolve()
  await eventually(async () => (await engine.get(id))!.title === 'Rain from Zen')
})
