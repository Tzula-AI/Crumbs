import { existsSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { DecodedImage } from '../../src/main/engine/contract'
import { decodeFakePng, fakePng, otherAi, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

test('a saved picture keeps its bytes, size, context and place in the library after a restart', async () => {
  const first = await space.open()
  const bytes = fakePng(800, 600, [[250, 10, 10]])
  const saved = await first.save({ kind: 'image', bytes, note: 'red wall', pageUrl: 'https://www.instagram.com/p/1' })
  expect(saved).toMatchObject({ type: 'image', width: 800, height: 600, note: 'red wall', source: 'Instagram', ai: 'off' })
  expect(saved.image).toBe(`media://item/${saved.id}`)
  await first.close()

  const second = await space.open()
  expect(await second.get(saved.id)).toEqual(saved)
  expect(second.mediaFile('item', saved.id)).toMatchObject({ mime: 'image/png' })
  expect(readdirSync(join(space.dir, 'media'))).toEqual([`${saved.id}.png`])
})

test('a file that is not a supported picture is refused and leaves nothing behind', async () => {
  const engine = await space.open()
  await expect(engine.save({ kind: 'image', bytes: new TextEncoder().encode('<svg/>') })).rejects.toThrow('Only PNG')
  expect(readdirSync(join(space.dir, 'media'))).toEqual([])
  expect((await engine.query({})).total).toBe(0)
})

test('picture files are removed when the library can not store the item', async () => {
  const engine = await space.open()
  const outside = new DatabaseSync(join(space.dir, 'crumbs.db'))
  outside.exec(`CREATE TRIGGER refuse BEFORE INSERT ON items BEGIN SELECT RAISE(ABORT, 'full'); END`)
  outside.close()
  await expect(engine.save({ kind: 'image', bytes: fakePng(10, 10) })).rejects.toThrow()
  expect(readdirSync(join(space.dir, 'media'))).toEqual([])
  expect(readdirSync(join(space.dir, 'thumbs'))).toEqual([])
})

test.each(['../../crumbs', '..%2fcrumbs.db', '', 'x', '00000000-0000-0000-0000-000000000000/../../crumbs.db'])(
  'media lookup refuses the id %j',
  async (id) => {
    const engine = await space.open()
    expect(engine.mediaFile('item', id)).toBeNull()
  }
)

test('binned items vanish from every view and come back where they were', async () => {
  const engine = await space.open()
  const cup = await engine.save({ kind: 'text', text: 'Blue cup' })
  const bowl = await engine.save({ kind: 'text', text: 'Blue bowl' })
  await engine.update(cup.id, { tags: ['ceramic'] })
  await engine.update(bowl.id, { tags: ['ceramic'] })
  const board = await engine.createBoard('Kitchen', [cup.id, bowl.id])
  const before = await engine.board(board.id)

  await engine.moveToBin([cup.id])
  expect(await engine.get(cup.id)).toBeNull()
  expect(await titles(engine.query({}))).toEqual(['Blue bowl'])
  expect(await titles(engine.query({ text: 'blue' }))).toEqual(['Blue bowl'])
  expect(await engine.mostUsedTags()).toEqual([{ tag: 'ceramic', count: 1 }])
  expect(await engine.similar(bowl.id)).toEqual([])
  expect(await engine.board(board.id)).toMatchObject({ count: 1, placements: [{ itemId: bowl.id }] })

  await engine.restoreFromBin([cup.id])
  expect(await engine.board(board.id)).toEqual(before)
})

test('items are purged with their files only after 30 days in the bin', async () => {
  const engine = await space.open()
  const old = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  const recent = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  const oldFile = engine.mediaFile('item', old.id)!.path
  await engine.moveToBin([old.id, recent.id])
  await engine.close()

  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  const daysAgo = (days: number) => Date.now() - days * 86_400_000
  db.prepare('UPDATE items SET binned_at = ? WHERE id = ?').run(daysAgo(31), old.id)
  db.prepare('UPDATE items SET binned_at = ? WHERE id = ?').run(daysAgo(29), recent.id)
  db.close()

  const reopened = await space.open()
  await reopened.restoreFromBin([old.id, recent.id])
  expect((await reopened.query({})).items.map((item) => item.id)).toEqual([recent.id])
  expect(existsSync(oldFile)).toBe(false)
})

test('files no item uses are removed at start while binned pictures stay', async () => {
  const engine = await space.open()
  const kept = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  const binned = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  await engine.moveToBin([binned.id])
  await engine.close()
  const stray = crypto.randomUUID()
  writeFileSync(join(space.dir, 'media', `${stray}.png`), 'stray')
  writeFileSync(join(space.dir, 'thumbs', `${stray}.jpg`), 'stray')
  writeFileSync(join(space.dir, 'media', `${kept.id}.gif`), 'stray')
  writeFileSync(join(space.dir, 'media', `${kept.id}.png.1.partial`), 'stray')

  await space.open()
  const ids = [kept.id, binned.id].sort()
  expect(readdirSync(join(space.dir, 'media')).sort()).toEqual(ids.map((id) => `${id}.png`))
  expect(readdirSync(join(space.dir, 'thumbs')).sort()).toEqual(ids.map((id) => `${id}.jpg`))
})

test('pictures from before the database was lost are not swept away', async () => {
  const engine = await space.open()
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(10, 10) })
  await engine.close()
  const file = join(space.dir, 'media', `${id}.png`)
  const anHourAgo = Date.now() / 1000 - 3600
  utimesSync(file, anHourAgo, anHourAgo)
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(space.dir, `crumbs.db${suffix}`), { force: true })

  await space.open()
  expect(existsSync(file)).toBe(true)
})

test('closing waits for a save in progress', async () => {
  const decoding = Promise.withResolvers<void>()
  const bytes = fakePng(10, 10)
  const engine = await space.open({
    async decodeImage(received): Promise<DecodedImage> {
      await decoding.promise
      return decodeFakePng(received)
    }
  })
  const saving = engine.save({ kind: 'image', bytes })
  const closing = engine.close()
  decoding.resolve()
  const { id } = await saving
  await closing
  expect(await (await space.open()).get(id)).toMatchObject({ width: 10 })
})

test('a directly saved picture that is too large says so', async () => {
  const engine = await space.open({ decodeImage: () => Promise.reject(new Error('This picture is too large.')) })
  await expect(engine.save({ kind: 'image', bytes: fakePng(10, 10) })).rejects.toThrow('This picture is too large.')
})

test('one change notice covers a burst of changes', async () => {
  const onLibraryChange = vi.fn()
  const engine = await space.open({ onLibraryChange })
  const board = await engine.createBoard('Ideas')
  for (let count = 0; count < 20; count++) await engine.renameBoard(board.id, `Ideas ${count}`)
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(onLibraryChange.mock.calls.length).toBeGreaterThanOrEqual(1)
  expect(onLibraryChange.mock.calls.length).toBeLessThanOrEqual(3)
})

test('settings survive a restart, never reveal the key and refuse bad values', async () => {
  const engine = await space.open()
  expect(await engine.settings()).toMatchObject({ shortcutCapture: 'CommandOrControl+Shift+1', shortcutCopied: 'CommandOrControl+Shift+2', theme: 'system', hasKey: false })
  const changes = { theme: 'dark', shortcutCapture: 'Control+Shift+4', agentAccess: 'read', hasFinishedSetup: true } as const
  const updated = await engine.updateSettings({ ...changes, aiProvider: 'openai', aiKey: 'secret-key-value' })
  expect(updated).toMatchObject({ ...changes, hasKey: true })
  expect(JSON.stringify(updated)).not.toContain('secret-key-value')

  await expect(engine.updateSettings({ shortcutCapture: 'S' })).rejects.toThrow('shortcut')
  await expect(engine.updateSettings({ shortcutCapture: 'Alt+Shift+F' })).rejects.toThrow('already in use')
  await expect(engine.updateSettings({ ...otherAi, aiBaseUrl: 'file:///etc' })).rejects.toThrow('web address')
  await expect(engine.updateSettings({ theme: 'pink' as 'dark' })).rejects.toThrow()
  await expect(engine.updateSettings({ agentAccess: 'all' as 'read' })).rejects.toThrow()
  await expect(engine.updateSettings({ shortcutCopied: 'Control+Shift+4' })).rejects.toThrow('already in use')
  const withoutShortcuts = await engine.updateSettings({ shortcutCopied: '', shortcutSearch: '' })
  expect(withoutShortcuts).toMatchObject({ shortcutCopied: '', shortcutSearch: '' })
  await engine.close()

  const reopened = await space.open()
  expect(await reopened.settings()).toEqual(withoutShortcuts)
  expect(await reopened.updateSettings({ aiKey: '' })).toMatchObject({ hasKey: false })
})

test('a save can keep the date of its file, and the same content is recognised', async () => {
  const engine = await space.open()
  const old = await engine.save({ kind: 'image', bytes: fakePng(40, 30), createdAt: 1_600_000_000_000 })
  const later = await engine.save({ kind: 'image', bytes: fakePng(50, 30), createdAt: Date.now() + 1_000_000 })
  expect(old.createdAt).toBe(1_600_000_000_000)
  expect(later.createdAt).toBeLessThanOrEqual(Date.now())
  expect((await engine.query({})).items.map(({ id }) => id)).toEqual([later.id, old.id])
  expect(await engine.findSame(fakePng(40, 30))).toEqual({ id: old.id, isBinned: false })
  await engine.moveToBin([old.id])
  expect(await engine.findSame(fakePng(40, 30))).toEqual({ id: old.id, isBinned: true })
  expect(await engine.findSame(fakePng(60, 30))).toBeNull()
  expect(await engine.putOnDisk()).toBe(true)
})
