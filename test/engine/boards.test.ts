import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Placement } from '@shared/types'
import { fakePng, testSpace, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

function overlaps(placements: Placement[]): [string, string][] {
  return placements.flatMap((one, index) =>
    placements
      .slice(index + 1)
      .filter(
        (other) => one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h && other.y < one.y + one.h
      )
      .map((other): [string, string] => [one.itemId, other.itemId])
  )
}

test('new items keep their shape and never cover what is on the board, even after it was rearranged', async () => {
  const engine = await space.open()
  const sizes = [[800, 600], [300, 900], [1000, 200], [500, 500], [640, 360], [200, 800], [900, 900], [400, 300], [1600, 900]]
  const items = []
  for (const [width, height] of sizes) items.push(await engine.save({ kind: 'image', bytes: fakePng(width, height) }))
  const ids = items.map((item) => item.id)
  const board = await engine.createBoard('Moods', ids.slice(0, 5))

  const first = (await engine.board(board.id))!.placements
  expect(overlaps(first)).toEqual([])
  expect(first[0]).toMatchObject({ w: 240, h: 180 })
  expect(first[1]).toMatchObject({ w: 240, h: 720 })

  const moved = first.map((placement, index) => ({ ...placement, x: index * 131 - 200, y: index * 760, w: 310, h: 700 }))
  await engine.setPlacements(board.id, moved)
  await engine.addToBoard(board.id, [...ids.slice(3), ids[8]])
  const all = (await engine.board(board.id))!.placements
  expect(all).toHaveLength(9)
  expect(all.slice(0, 5)).toEqual(moved)
  expect(overlaps(all)).toEqual([])
  expect(new Set(all.map((placement) => placement.z)).size).toBe(9)
})

test('deleting a board keeps its items', async () => {
  const engine = await space.open()
  const board = await engine.createBoard('Trip')
  const item = await engine.save({ kind: 'text', text: 'Pack light', boardId: board.id })
  expect(item.boardIds).toEqual([board.id])
  expect((await engine.query({ boardId: board.id })).total).toBe(1)
  await engine.deleteBoardKeepingItems(board.id)
  expect(await engine.board(board.id)).toBeNull()
  expect((await engine.get(item.id))!.boardIds).toEqual([])
})

test('a capture is kept even when its board was deleted meanwhile', async () => {
  const engine = await space.open()
  const board = await engine.createBoard('Gone')
  await engine.deleteBoardKeepingItems(board.id)
  await engine.save({ kind: 'text', text: 'Still here', boardId: board.id })
  expect((await engine.query({})).total).toBe(1)
})
