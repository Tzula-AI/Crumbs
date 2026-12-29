import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { copyV3Library, exampleAi, fakeAi, fakePng, settled, testSpace, titles, v3SavedAt, withoutSounds, type TestSpace } from './helpers'

const pictureId = '9041632a-c8a6-43e1-9609-e2d42266f8d6'
const songId = '83c0e6fc-70bf-4b82-92fc-6c2869fa9067'
const noteId = 'ed698412-cc4c-4c6e-8e72-82c277f98459'
const binnedId = '00c105a3-bbf0-476f-b659-81d121f62fc6'
const soonAfter = { now: () => v3SavedAt + 60_000 }

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

function changeOldPreferences(change: (preferences: Record<string, unknown>) => void): void {
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  const { value } = db.prepare(`SELECT value FROM settings WHERE name = 'preferences'`).get() as { value: string }
  const preferences = JSON.parse(value)
  change(preferences)
  db.prepare(`UPDATE settings SET value = ? WHERE name = 'preferences'`).run(JSON.stringify(preferences))
  db.close()
}

test('a version 3 library opens with its items, files, board places, bin and embeddings', async () => {
  copyV3Library(space.dir)
  const engine = await space.open({}, soonAfter)
  expect((await engine.query({})).items.map(({ id }) => id)).toEqual([noteId, songId, pictureId])
  expect(await engine.get(pictureId)).toMatchObject({
    type: 'image',
    title: 'Quiet corner',
    note: 'red wall',
    source: 'Instagram',
    readableText: 'HELLO',
    tags: ['interior', 'calm', 'workspace'],
    width: 800,
    height: 600,
    mime: 'image/png',
    sizeBytes: fakePng(1, 1).length,
    media: '',
    pages: [],
    component: null,
    styleIds: [],
    isPrivate: false,
    binnedAt: null
  })
  expect(await engine.get(songId)).toMatchObject({ type: 'music', title: 'Teardrop', artist: 'Massive Attack' })
  expect(statSync(engine.mediaFile('item', pictureId)!.path).size).toBe(15)

  const [{ id: boardId }] = await engine.boards()
  expect((await engine.board(boardId))!.placements.map(({ itemId }) => itemId)).toEqual([pictureId, noteId])
  expect((await engine.query({ isInBin: true })).items.map(({ id }) => id)).toEqual([binnedId])
  await engine.restoreFromBin([binnedId])
  expect((await engine.board(boardId))!.placements.map(({ itemId }) => itemId)).toEqual([pictureId, noteId, binnedId])
  expect(readdirSync(join(space.dir, 'media'))).toHaveLength(2)

  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  expect(db.prepare('SELECT count(*) AS count FROM embeddings').get()).toEqual({ count: 4 })
  db.close()
})

test('words saved in version 3 are still found, and edited ones replace them', async () => {
  copyV3Library(space.dir)
  const engine = await space.open({}, soonAfter)
  expect(await titles(engine.query({ text: 'massive attack' }))).toEqual(['Teardrop'])
  expect(await titles(engine.query({ text: 'travel' }))).toEqual(['Packing rule'])
  await engine.update(noteId, { tags: ['holiday'] })
  expect(await titles(engine.query({ text: 'travel' }))).toEqual([])
  expect(await titles(engine.query({ text: 'holiday' }))).toEqual(['Packing rule'])
})

test('old default shortcuts move to the new one, other settings stay, and setup is not shown again', async () => {
  copyV3Library(space.dir)
  const settings = await (await space.open({}, soonAfter)).settings()
  expect(settings).toMatchObject({
    shortcutCapture: 'CommandOrControl+Shift+1',
    shortcutSearch: 'Alt+Shift+F',
    theme: 'dark',
    aiEnabled: false,
    agentAccess: 'off',
    hasFinishedSetup: true
  })
  expect(settings).not.toHaveProperty('shortcutArea')
})

test('a shortcut the person chose is kept', async () => {
  copyV3Library(space.dir)
  changeOldPreferences((preferences) => (preferences.shortcutCapture = 'Control+Alt+K'))
  expect(await (await space.open({}, soonAfter)).settings()).toMatchObject({ shortcutCapture: 'Control+Alt+K' })
})

test('a search shortcut that equals the new default does not end up doing two things', async () => {
  copyV3Library(space.dir)
  changeOldPreferences((preferences) => (preferences.shortcutSearch = 'CommandOrControl+Shift+1'))
  const engine = await space.open({}, soonAfter)
  const { shortcutCapture, shortcutSearch } = await engine.settings()
  expect(shortcutCapture).not.toBe(shortcutSearch)
  expect(await engine.updateSettings({ theme: 'light' })).toMatchObject({ theme: 'light' })
})

test('the shortcut for copied things is on, unless the person already uses its keys', async () => {
  copyV3Library(space.dir)
  changeOldPreferences((preferences) => (preferences.shortcutCapture = 'Control+Shift+2'))
  const engine = await space.open({}, soonAfter)
  expect(await engine.settings()).toMatchObject({ shortcutCapture: 'Control+Shift+2', shortcutCopied: '' })
  expect(await engine.updateSettings({ shortcutCopied: 'Alt+Shift+V' })).toMatchObject({ shortcutCopied: 'Alt+Shift+V' })
})

test('a library with items but no saved settings counts as set up, a new one does not', async () => {
  const fresh = await space.open()
  expect(await fresh.settings()).toMatchObject({ hasFinishedSetup: false, agentAccess: 'off' })
  await fresh.close()

  const older = testSpace()
  copyV3Library(older.dir)
  const db = new DatabaseSync(join(older.dir, 'crumbs.db'))
  db.exec(`DELETE FROM settings WHERE name = 'preferences'`)
  db.close()
  try {
    expect(await (await older.open({}, soonAfter)).settings()).toMatchObject({ hasFinishedSetup: true })
  } finally {
    await older.cleanUp()
  }
})

test('a library from before styles remembered their words keeps its thumbnails and withholds what came from private items', async () => {
  const ai = fakeAi()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const letter = await engine.save({ kind: 'image', bytes: fakePng(40, 30) })
  const poster = await engine.save({ kind: 'image', bytes: fakePng(40, 30) })
  for (const { id } of [letter, poster]) await settled(engine, id)
  await engine.update(poster.id, { tags: ['poster'] })
  const generated = await engine.createStyle('Custody', [letter.id, poster.id])
  await engine.updateStyle(generated.id, { description: 'Often tagged custody.' })
  const own = await engine.createStyle('My words', [letter.id, poster.id])
  await engine.close()

  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec(`
    INSERT INTO style_suggestions (id, name, description, item_seqs, look, state, offered_at)
      VALUES ('s1', 'Custody', 'Often tagged custody.', '[]', '{"namedFrom":["${letter.id}","${poster.id}"]}', 'accepted', 1);
    ${withoutSounds}
    ALTER TABLE styles DROP COLUMN suggested_name;
    ALTER TABLE styles DROP COLUMN suggested_description;
    ALTER TABLE styles DROP COLUMN named_from;
    ALTER TABLE items DROP COLUMN thumb_ext;
    ALTER TABLE pages DROP COLUMN thumb_ext;
    DROP TABLE shared_words;
    DROP INDEX items_to_search;
    DROP TABLE views;
    DROP TABLE index_work;
    DROP TABLE picture_texts;
    CREATE TABLE local_vectors (item_seq INTEGER NOT NULL, page INTEGER NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (item_seq, page));
    DROP TABLE file_texts;
    DROP TABLE chat_items;
    DROP TABLE chat_messages;
    DROP TABLE chats;
    UPDATE items SET is_private = 1 WHERE id = '${letter.id}';
    PRAGMA user_version = 5;
  `)
  db.close()

  const upgraded = await space.open()
  const thumb = upgraded.mediaFile('thumb', poster.id)!
  expect(thumb.mime).toBe('image/jpeg')
  expect(existsSync(thumb.path)).toBe(true)
  expect(await upgraded.style(generated.id)).toMatchObject({ name: 'Custody', description: 'Often tagged custody.' })
  const told = await upgraded.stylesForAgents()
  expect(JSON.stringify(told)).not.toMatch(/custody/i)
  expect(told.find(({ id }) => id === own.id)).toMatchObject({ name: 'My words', count: 1 })
  await upgraded.close()
  const after = new DatabaseSync(join(space.dir, 'crumbs.db'))
  const embedded = after.prepare('SELECT items.id FROM embeddings JOIN items ON seq = item_seq').all().map((row) => row.id)
  after.close()
  expect(embedded).toEqual([poster.id])
})
