import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { copyV3Library, fakePng, testSpace, titles, v3SavedAt, type TestSpace } from './helpers'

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
