import { expect, test } from 'vitest'
import type { Item } from '../../src/shared/types'
import { RecentSaves } from '../../src/main/capture/recent-saves'

const item = (id: string) => ({ id }) as Item
const settled = () => new Promise((done) => setTimeout(done))

test('undo goes back one item at a time, even when an item was saved again', async () => {
  const saves = new RecentSaves()
  for (const id of ['first', 'second', 'second']) saves.add(Promise.resolve(item(id)))
  await settled()
  expect((await saves.takeLast())?.id).toBe('second')
  expect((await saves.takeLast())?.id).toBe('first')
  expect(saves.takeLast()).toBeUndefined()
})

test('a failed save and an item already taken back are never undone', async () => {
  const saves = new RecentSaves()
  saves.add(Promise.resolve(item('kept')))
  saves.add(Promise.resolve(item('gone')))
  saves.add(Promise.reject(new Error('disk full')))
  await settled()
  saves.forgetItem('gone')
  expect((await saves.takeLast())?.id).toBe('kept')
  expect(saves.takeLast()).toBeUndefined()
})
