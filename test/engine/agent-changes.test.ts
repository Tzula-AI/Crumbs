import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AgentChange, Engine } from '../../src/main/engine/contract'
import { databasePath } from '../../src/main/engine/database'
import { testSpace, withoutHiding, type TestSpace } from './helpers'

let space: TestSpace
let engine: Engine
const agent = 'A local agent'
const note = { kind: 'text', text: 'An idea', title: 'Idea' } as const
const edit = { do: 'edit' as const, addTags: ['blue'], removeTags: [] }

beforeEach(async () => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
  engine = await space.open()
})

afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

async function reopen() {
  await engine.close()
  engine = await space.open()
}

async function apply(change: AgentChange) {
  const done = await engine.changeForAgent(agent, change)
  expect(done).not.toBeNull()
  return done!
}

test('a save includes board placement, and its activity and undo survive reopening', async () => {
  const board = await engine.createBoard('Ideas')
  const { item, changeId } = await engine.saveForAgent(agent, { ...note, boardId: board.id })
  expect(item.boardIds).toEqual([board.id])
  await reopen()
  expect(await engine.agentActivity()).toEqual([{ id: changeId, agent, at: expect.any(Number), text: 'Saved Idea', isUndone: false }])
  expect(await engine.undoForAgent(changeId)).toBe('Saved Idea')
  expect(await engine.get(item.id)).toBeNull()
  await engine.emptyBin()
  await reopen()
  expect(await engine.agentActivity()).toEqual([])
  await expect(engine.undoForAgent(changeId)).rejects.toThrow()
})

test.each([{ title: 'My title' }, { note: 'My note' }, { tags: ['mine'] }])('a save cannot be undone over an edit to %o', async (patch) => {
  const { item, changeId } = await engine.saveForAgent(agent, note)
  await engine.update(item.id, patch)
  await expect(engine.undoAgentChange(changeId)).rejects.toThrow(/edited/)
  expect(await engine.get(item.id)).toMatchObject(patch)
  expect(await engine.agentActivity()).toMatchObject([{ isUndone: false }])
})

test('a save can still be undone after AI gave it a title and tags', async () => {
  const { item, changeId } = await engine.saveForAgent(agent, { kind: 'text', text: 'An idea' })
  const db = new DatabaseSync(databasePath(space.dir))
  db.prepare("UPDATE items SET title = 'Written by AI', tags = '[\"idea\"]' WHERE id = ?").run(item.id)
  db.close()
  await engine.undoForAgent(changeId)
  expect(await engine.get(item.id)).toBeNull()
})

test('deleting for good also forgets the words agents changed, and only of that item', async () => {
  const [one, two] = [await engine.save(note), await engine.save(note)]
  const both = await apply({ ...edit, ids: [one.id, two.id] })
  await apply({ ...edit, ids: [one.id], note: 'A secret plan' })
  await engine.moveToBin([one.id])
  await engine.deleteForever([one.id])
  await reopen()
  expect(await engine.agentActivity()).toMatchObject([{ id: both.changeId, text: 'Changed the tags of 1 thing' }])
  const db = new DatabaseSync(databasePath(space.dir))
  expect(JSON.stringify(db.prepare('SELECT * FROM agent_changes').all())).not.toMatch(/secret/)
  db.close()
  await engine.undoAgentChange(both.changeId)
  expect((await engine.get(two.id))?.tags).toEqual([])
})

test('an undo that would change nothing says so', async () => {
  const { id } = await engine.save(note)
  const done = await apply({ do: 'edit', ids: [id], title: 'Edited', addTags: [], removeTags: [] })
  await engine.update(id, { title: 'Mine' })
  await expect(engine.undoAgentChange(done.changeId)).rejects.toThrow(/no longer/)
  expect(await engine.agentActivity()).toMatchObject([{ isUndone: false }])
})

test('undoing a new style keeps one the person described', async () => {
  const { id } = await engine.save(note)
  const made = await apply({ do: 'add', kind: 'style', name: 'Calm', mayCreate: true, ids: [id] })
  const [style] = await engine.styles()
  await engine.updateStyle(style.id, { description: 'Soft light and wood' })
  await expect(engine.undoForAgent(made.changeId)).rejects.toThrow(/no longer/)
  expect(await engine.style(style.id)).toMatchObject({ description: 'Soft light and wood', count: 1 })
})

test('edit undo keeps fields the person changed, and owner undo works after making the item private', async () => {
  const { id } = await engine.save(note)
  const done = await apply({ ...edit, ids: [id], title: 'Edited', note: 'New note' })
  expect(await engine.getShared(id)).toMatchObject({ title: 'Edited', tags: ['blue'], note: 'New note' })
  await engine.update(id, { title: 'Mine', isPrivate: true })
  await reopen()
  await expect(engine.undoForAgent(done.changeId)).rejects.toThrow(/not available/)
  expect(await engine.agentActivity()).toMatchObject([{ text: done.text, isUndone: false }])
  await engine.undoAgentChange(done.changeId)
  expect(await engine.get(id)).toMatchObject({ title: 'Mine', tags: [], note: note.text, isPrivate: true })
})

test('mixed batches reject unavailable items identically without changing the shared one', async () => {
  const shared = await engine.save(note)
  const hidden = await engine.save({ ...note, isPrivate: true })
  const held = await engine.saveHeld(note)
  const binned = await engine.save(note)
  await engine.moveToBin([binned.id])
  for (const id of [hidden.id, held.id, binned.id, 'unknown']) {
    expect(await engine.getShared(id)).toBeNull()
    await expect(engine.changeForAgent(agent, { ...edit, ids: [shared.id, id] })).rejects.toThrow('One or more items are not available.')
  }
  expect((await engine.getShared(shared.id))?.tags).toEqual([])
  expect(await engine.agentActivity()).toEqual([])
})

test.each(['board', 'style'] as const)('%s membership, rename and creation undo in reverse order after reopening', async (kind) => {
  const { id } = await engine.save(note)
  const other = await engine.save(note)
  const made = await apply({ do: 'add', kind, name: 'Ideas', mayCreate: true, ids: [id] })
  const group = (kind === 'board' ? await engine.boards() : await engine.stylesForAgents())[0]
  const added = await apply({ do: 'add', kind, name: 'IDEAS', mayCreate: false, ids: [id, other.id] })
  expect(added.count).toBe(1)
  const renamed = await apply({ do: 'rename', kind, name: group.id, newName: 'New ideas' })
  const removed = await apply({ do: 'remove', kind, name: 'new ideas', ids: [other.id] })
  const current = () => kind === 'board' ? engine.board(group.id) : engine.style(group.id)
  await reopen()
  expect(await current()).toMatchObject({ name: 'New ideas', count: 1 })
  expect(await engine.undoForAgent(removed.changeId)).toBe(removed.text)
  expect(await current()).toMatchObject({ count: 2 })
  await engine.undoForAgent(renamed.changeId)
  expect(await current()).toMatchObject({ name: 'Ideas' })
  await engine.undoForAgent(added.changeId)
  expect(await current()).toMatchObject({ count: 1 })
  await engine.undoForAgent(made.changeId)
  expect(await current()).toBeNull()
})

test.each(['board', 'style'] as const)('hidden %s cannot be targeted or duplicated and a mixed group cannot be renamed', async (kind) => {
  const hidden = await engine.saveHeld(note)
  const { id } = await engine.save(note)
  const group = kind === 'board' ? await engine.createBoard('Hidden', [hidden.id]) : await engine.createStyle('Hidden', [hidden.id])
  const add = { do: 'add', kind, name: 'hidden', ids: [id], mayCreate: false } as const
  await expect(engine.changeForAgent(agent, { ...add, ids: [id] })).rejects.toThrow(/create/)
  await expect(engine.changeForAgent(agent, { ...add, ids: [id], mayCreate: true })).rejects.toThrow(/cannot be used/)
  await expect(engine.changeForAgent(agent, { do: 'remove', kind, name: group.id, ids: [id] })).rejects.toThrow(/No matching/)
  const rename: AgentChange = { do: 'rename', kind, name: 'HIDDEN', newName: 'Different' }
  await expect(engine.changeForAgent(agent, rename)).rejects.toThrow(/No matching/)
  if (kind === 'board') await expect(engine.saveForAgent(agent, { ...note, boardId: group.id })).rejects.toThrow(/not available/)
  if (kind === 'board') await engine.addToBoard(group.id, [id])
  else await engine.addToStyle(group.id, [id])
  await expect(engine.changeForAgent(agent, rename)).rejects.toThrow(/not available/)
  expect(await engine.agentActivity()).toEqual([])
})

test('a repeated group name requires an id, and undo cannot overwrite a newer placement', async () => {
  const { id } = await engine.save(note)
  const board = await engine.createBoard('Red', [id])
  await engine.createBoard('RED')
  await expect(engine.changeForAgent(agent, { do: 'remove', kind: 'board', name: 'red', ids: [id] })).rejects.toThrow(/id/)
  const removed = await apply({ do: 'remove', kind: 'board', name: board.id, ids: [id] })
  await engine.addToBoard(board.id, [id])
  const newer = { ...(await engine.board(board.id))!.placements[0], x: 500 }
  await engine.setPlacements(board.id, [newer])
  await expect(engine.undoForAgent(removed.changeId)).rejects.toThrow()
  expect((await engine.board(board.id))!.placements).toEqual([newer])
})

test('bin undo restores only the original binning, even when the clock has not advanced', async () => {
  await engine.close()
  const now = Date.now()
  engine = await space.open({}, { now: () => now })
  const one = await engine.save(note)
  const two = await engine.save(note)
  const done = await apply({ do: 'bin', ids: [one.id, two.id] })
  expect(done.text).toBe('Moved 2 things to the bin')
  expect(await engine.getShared(one.id)).toBeNull()
  await engine.restoreFromBin([one.id])
  await engine.moveToBin([one.id])
  await reopen()
  await engine.undoForAgent(done.changeId)
  expect(await engine.get(one.id)).toBeNull()
  expect(await engine.getShared(two.id)).toMatchObject({ id: two.id })
})

test('batch and field limits are checked before applying any edits', async () => {
  const { id } = await engine.save(note)
  const other = await engine.save(note)
  const requests: AgentChange[] = [
    { do: 'bin', ids: [] }, { do: 'bin', ids: [id, id] }, { do: 'bin', ids: Array.from({ length: 201 }, (_, i) => String(i)) },
    { ...edit, ids: [id, other.id], title: 'x' }, { ...edit, ids: [id, other.id], note: '' },
    { ...edit, ids: [id], title: 'x'.repeat(201) }, { ...edit, ids: [id], note: 'x'.repeat(5001) },
    { do: 'add', kind: 'board', name: ' ', ids: [id], mayCreate: true },
    { do: 'add', kind: 'style', name: 'x'.repeat(101), ids: [id], mayCreate: true }
  ]
  for (const request of requests) await expect(engine.changeForAgent(agent, request)).rejects.toThrow()
  expect(await engine.agentActivity()).toEqual([])
  expect(await engine.get(id)).toMatchObject({ title: note.title, tags: [] })
})

test('failure recording activity rolls back nested edits, saves and board placement', async () => {
  const one = await engine.save(note)
  const two = await engine.save(note)
  const board = await engine.createBoard('Ideas')
  const db = new DatabaseSync(databasePath(space.dir))
  try {
    db.exec("CREATE TRIGGER reject_change AFTER INSERT ON agent_changes BEGIN SELECT RAISE(ABORT, 'activity failed'); END")
    await expect(engine.changeForAgent(agent, { ...edit, ids: [one.id, two.id] })).rejects.toThrow('activity failed')
    await expect(engine.saveForAgent(agent, { ...note, boardId: board.id })).rejects.toThrow('activity failed')
    expect(db.prepare('SELECT count(*) AS total FROM items').get()?.total).toBe(2)
    expect((await engine.board(board.id))?.placements).toEqual([])
    expect((await engine.get(one.id))?.tags).toEqual([])
    expect((await engine.get(two.id))?.tags).toEqual([])
    expect(await engine.agentActivity()).toEqual([])
  } finally {
    db.close()
  }
})

test('the previous library upgrades in place and only the newest 200 changes are kept', async () => {
  const { id } = await engine.save(note)
  await engine.close()
  const db = new DatabaseSync(databasePath(space.dir))
  db.exec(`${withoutHiding} DROP TABLE markups; DROP TABLE agent_changes; PRAGMA user_version = 11`)
  db.close()
  engine = await space.open()
  const ids = []
  for (let i = 0; i <= 200; i++) ids.push((await apply({ ...edit, ids: [id], note: String(i) })).changeId)
  expect((await engine.agentActivity()).map((row) => row.id)).toEqual(ids.slice(-20).reverse())
  await engine.undoForAgent(ids.at(-1)!)
  expect((await engine.get(id))?.note).toBe('199')
  const kept = new DatabaseSync(databasePath(space.dir))
  expect(kept.prepare('SELECT id FROM agent_changes ORDER BY rowid').all().map((row) => row.id)).toEqual(ids.slice(-200))
  kept.close()
})
