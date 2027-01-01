import { expect, test, vi } from 'vitest'
import type { CaptureMemory } from '../../src/main/capture/memory'
import { keepDraft, startNote } from '../../src/main/capture/note'
import { Notes } from '../../src/main/capture/notes'
import { RecentSaves } from '../../src/main/capture/recent-saves'
import type { CaptureOptions } from '../../src/main/capture'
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

test('the pencil shows only for one save that can be marked up', async () => {
  const problems: Record<string, string> = { shot: '', clip: 'GIFs and moving pictures cannot be marked up.' }
  const told: unknown[] = []
  const engine = { markup: async (id: string) => ({ problem: problems[id], revision: 0, marks: [] }), releaseAi: vi.fn() } as unknown as CaptureOptions['engine']
  const notes = new Notes({
    options: { engine, memory: { current: { extensionOffers: 3 } } as CaptureMemory, lacksExtension: () => false, untilDone: (work) => work },
    saves: new RecentSaves(), frontPage: async () => ({ pageUrl: '', pageTitle: '', source: '' }),
    tell: (channel, value) => told.push([channel, value]), opened: () => {}, ended: () => {}, failed: () => {}
  })
  const save = (id: string) => Promise.resolve({ id, note: '' } as Item)
  for (const saves of [['shot'], ['clip'], ['shot', 'shot']]) {
    told.length = 0
    const note = notes.open(saves.map(save), { look: 'video' })
    await vi.waitFor(() => expect(told).toHaveLength(saves.length === 1 ? 1 : 0))
    await Promise.all(note.saves)
    expect(told).toEqual(saves.length === 1 ? [['dock:can-mark', saves[0] === 'shot']] : [])
    await notes.commit()
  }
})

test('a note lets AI read the save only after marking up has begun', async () => {
  const order: string[] = []
  const engine = { markup: async () => null, releaseAi: () => order.push('released') } as unknown as CaptureOptions['engine']
  const notes = new Notes({
    options: { engine, memory: { current: { extensionOffers: 3 } } as CaptureMemory, lacksExtension: () => false, untilDone: (work) => work },
    saves: new RecentSaves(), frontPage: async () => ({ pageUrl: '', pageTitle: '', source: '' }),
    tell: () => {}, opened: () => {}, ended: () => {}, failed: () => {}
  })
  const begun = Promise.withResolvers<void>()
  notes.open([Promise.resolve({ id: 'shot', note: '' } as Item)], { look: 'video' })
  const kept = notes.commit(begun.promise.then(() => order.push('begun')))
  await new Promise((resolve) => setImmediate(resolve))
  expect(order).toEqual([])
  begun.resolve()
  await kept
  expect(order).toEqual(['begun', 'released'])
})
