import { expect, test, vi } from 'vitest'
import { keepDraft, startNote } from '../../src/main/capture/note'
import type { Item } from '../../src/shared/types'

test('a note, a board and the lock count for every copied file that could be saved', async () => {
  const engine = { update: vi.fn(async () => ({}) as Item), addToBoard: vi.fn(async () => {}), releaseAi: vi.fn() }
  const note = startNote([
    Promise.resolve({ id: 'one', note: '' } as Item), Promise.reject(new Error('too large')), Promise.resolve({ id: 'two', note: 'before' } as Item)
  ], () => {})
  clearInterval(note.holding)
  note.draft = { note: ' for the hall ', boardId: 'board', isPrivate: true }
  await keepDraft(engine, note)
  expect(engine.update.mock.calls).toEqual([
    ['one', { isPrivate: true }], ['one', { note: 'for the hall' }], ['two', { isPrivate: true }], ['two', { note: 'before\n\nfor the hall' }]
  ])
  expect(engine.addToBoard).toHaveBeenCalledWith('board', ['one', 'two'])
  expect(engine.releaseAi.mock.calls).toEqual([['one'], ['two']])
})
