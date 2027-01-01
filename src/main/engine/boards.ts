import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Board, BoardDetail, Placement } from '@shared/types'
import { transaction } from './database'
import { columnWidth, defaultHeight, isFree, placeNext, type Box } from './layout'
import { markName } from './groupnames'
import type { Library } from './library'
import type { Writer } from './writers'

const maxCovers = 4

type PlacedBox = Box & { item_seq: number }

export class Boards {
  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library
  ) {}

  list(): Board[] {
    const boards = this.db.prepare('SELECT id FROM boards ORDER BY created_at, rowid').all() as { id: string }[]
    return boards.map(({ id }) => this.board(id)!)
  }

  detail(id: string): BoardDetail | null {
    const board = this.board(id)
    if (!board) return null
    const placed = this.db
      .prepare(
        `SELECT item_seq AS seq, items.id AS itemId, x, y, w, h, z FROM placements JOIN items ON seq = item_seq
         WHERE board_id = ? AND binned_at IS NULL ORDER BY placements.rowid`
      )
      .all(id) as unknown as (Placement & { seq: number })[]
    return {
      ...board,
      items: this.library.itemsInOrder(placed.map(({ seq }) => seq)),
      placements: placed.map(({ itemId, x, y, w, h, z }) => ({ itemId, x, y, w, h, z }))
    }
  }

  create(name: string, itemIds: readonly string[], writer: Writer = 'person'): Board {
    const id = randomUUID()
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO boards (id, name, created_at) VALUES (?, ?, ?)').run(id, cleanName(name), this.library.now())
      this.place(id, itemIds)
      markName(this.db, 'boards', id, writer, itemIds)
    })
    return this.board(id)!
  }

  rename(id: string, name: string, writer: Writer = 'person'): void {
    this.requireBoard(id)
    const now = cleanName(name)
    if (now === this.nameOf(id)) return
    this.db.prepare('UPDATE boards SET name = ? WHERE id = ?').run(now, id)
    markName(this.db, 'boards', id, writer, this.itemIds(id))
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM boards WHERE id = ?').run(id)
  }

  exists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM boards WHERE id = ?').get(id) !== undefined
  }

  nameOf(id: string): string | undefined {
    return (this.db.prepare('SELECT name FROM boards WHERE id = ?').get(id) as { name: string } | undefined)?.name
  }

  itemIds(id: string): string[] {
    const rows = this.db.prepare('SELECT items.id FROM placements JOIN items ON seq = item_seq WHERE board_id = ?').all(id) as { id: string }[]
    return rows.map((row) => row.id)
  }

  add(id: string, itemIds: readonly string[]): void {
    this.requireBoard(id)
    transaction(this.db, () => this.place(id, itemIds))
  }

  remove(id: string, itemIds: readonly string[]): void {
    this.db
      .prepare(
        `DELETE FROM placements WHERE board_id = ?
         AND item_seq IN (SELECT seq FROM items WHERE items.id IN (SELECT value FROM json_each(?)))`
      )
      .run(id, JSON.stringify(itemIds))
  }

  setPlacements(id: string, placements: readonly Placement[]): void {
    this.requireBoard(id)
    const move = this.db.prepare(
      `UPDATE placements SET x = ?, y = ?, w = ?, h = ?, z = ?
       WHERE board_id = ? AND item_seq = (SELECT seq FROM items WHERE items.id = ?)`
    )
    transaction(this.db, () => {
      for (const { itemId, x, y, w, h, z } of placements) {
        if (![x, y, w, h, z].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error('This layout could not be saved.')
        move.run(x, y, w, h, Math.round(z), id, itemId)
      }
    })
  }

  fitNewPicture(seq: number, width: number, height: number): void {
    const emptyHeight = defaultHeight(0, 0)
    const untouched = this.db
      .prepare('SELECT board_id, x, y FROM placements WHERE item_seq = ? AND w = ? AND h = ?')
      .all(seq, columnWidth, emptyHeight) as { board_id: string; x: number; y: number }[]
    for (const { board_id, x, y } of untouched) {
      const others = this.boxes(board_id).filter((box) => box.item_seq !== seq)
      const h = defaultHeight(width, height)
      const inPlace = { x, y, w: columnWidth, h }
      const box = isFree(others, inPlace) ? inPlace : placeNext(others, h)
      this.db
        .prepare('UPDATE placements SET x = ?, y = ?, h = ? WHERE board_id = ? AND item_seq = ?')
        .run(box.x, box.y, box.h, board_id, seq)
    }
  }

  private board(id: string): Board | null {
    const board = this.db.prepare('SELECT id, name, created_at FROM boards WHERE id = ?').get(id) as
      | { id: string; name: string; created_at: number }
      | undefined
    if (!board) return null
    const visible = `FROM placements JOIN items ON seq = item_seq WHERE board_id = ? AND binned_at IS NULL`
    const { count } = this.db.prepare(`SELECT count(*) AS count ${visible}`).get(id) as { count: number }
    const covers = this.db
      .prepare(`SELECT items.id ${visible} AND media_ext <> '' ORDER BY placements.rowid DESC LIMIT ${maxCovers}`)
      .all(id) as { id: string }[]
    return {
      id: board.id,
      name: board.name,
      createdAt: board.created_at,
      count,
      covers: covers.map((cover) => this.library.thumbAddress(cover.id))
    }
  }

  private place(boardId: string, itemIds: readonly string[]): void {
    const taken = this.boxes(boardId)
    const alreadyPlaced = new Set(taken.map((box) => box.item_seq))
    let { z } = this.db.prepare('SELECT coalesce(max(z), 0) AS z FROM placements WHERE board_id = ?').get(boardId) as {
      z: number
    }
    const insert = this.db.prepare('INSERT INTO placements (board_id, item_seq, x, y, w, h, z) VALUES (?, ?, ?, ?, ?, ?, ?)')
    for (const itemId of itemIds) {
      const row = this.library.visibleRow(itemId)
      if (alreadyPlaced.has(row.seq)) continue
      alreadyPlaced.add(row.seq)
      const box = placeNext(taken, defaultHeight(row.width, row.height))
      taken.push({ ...box, item_seq: row.seq })
      insert.run(boardId, row.seq, box.x, box.y, box.w, box.h, ++z)
    }
  }

  private boxes(boardId: string): PlacedBox[] {
    return this.db
      .prepare('SELECT item_seq, x, y, w, h FROM placements WHERE board_id = ?')
      .all(boardId) as unknown as PlacedBox[]
  }

  private requireBoard(id: string): void {
    if (!this.exists(id)) throw new Error('This board no longer exists.')
  }
}

function cleanName(name: string): string {
  const clean = String(name).replace(/\s+/g, ' ').trim().slice(0, 100)
  if (!clean) throw new Error('Give the board a name.')
  return clean
}
