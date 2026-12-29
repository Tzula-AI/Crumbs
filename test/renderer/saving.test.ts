import { afterEach, expect, test, vi } from 'vitest'
import { saveCopiedIn, saveFilesIn, saveIn } from '../../src/renderer/src/app/saving'

const crumbs = {
  save: vi.fn(async () => ({ id: 'one' })),
  saveFiles: vi.fn(async () => [{ id: 'two' }, { id: 'three' }]),
  saveCopied: vi.fn(async () => [{ id: 'four' }]),
  addToStyle: vi.fn(async () => {})
}
vi.stubGlobal('window', { crumbs })
afterEach(() => { vi.clearAllMocks() })

const files = [new File(['a'], 'a.txt')]
const saveAll = async (place: { boardId: string; styleId: string }) => {
  await saveIn(place, { kind: 'text', text: 'hello' })
  await saveFilesIn(place, files)
  await saveCopiedIn(place)
}

test('everything added while a board is open goes on that board', async () => {
  await saveAll({ boardId: 'board', styleId: '' })
  expect(crumbs.save).toHaveBeenCalledWith({ kind: 'text', text: 'hello', boardId: 'board' })
  expect(crumbs.saveFiles).toHaveBeenCalledWith(files, { boardId: 'board' })
  expect(crumbs.saveCopied).toHaveBeenCalledWith('board')
  expect(crumbs.addToStyle).not.toHaveBeenCalled()
})

test('everything added while a style is open goes in that style', async () => {
  await saveAll({ boardId: '', styleId: 'style' })
  expect(crumbs.saveCopied).toHaveBeenCalledWith(undefined)
  expect(crumbs.addToStyle.mock.calls).toEqual([['style', ['one']], ['style', ['two', 'three']], ['style', ['four']]])
})
