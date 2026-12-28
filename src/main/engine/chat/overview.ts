import type { DatabaseSync } from 'node:sqlite'
import type { Style } from '@shared/types'
import { colorName } from '../colornames'
import { mayLeave } from '../library'
import type { Styles } from '../styles'

const maxTags = 40
const maxColors = 10
const maxStyles = 20
const maxBoards = 30
const maxSources = 10
const leadingColors = 3
const leastShared = 2

export interface Group {
  id: string
  name: string
  count: number
}

export class Overview {
  constructor(
    private readonly db: DatabaseSync,
    private readonly allStyles: Styles
  ) {}

  total(): number {
    return Number(this.db.prepare(`SELECT count(*) AS total FROM items WHERE ${mayLeave}`).get()!.total)
  }

  boards(): Group[] {
    return this.db
      .prepare(
        `SELECT boards.id, name, count(items.seq) AS count FROM boards
         LEFT JOIN placements ON board_id = boards.id LEFT JOIN items ON seq = item_seq AND ${mayLeave}
         GROUP BY boards.id HAVING count(items.seq) > 0 OR count(item_seq) = 0 ORDER BY count DESC, name`
      )
      .all() as unknown as Group[]
  }

  styles(): Style[] {
    return this.allStyles.listForAgents()
  }

  facts(): Record<string, unknown> {
    const kinds = this.counted(`SELECT type AS name, count(*) AS count FROM items WHERE ${mayLeave} GROUP BY type ORDER BY count DESC`)
    const tags = this.counted(
      `SELECT value AS name, count(*) AS count FROM items, json_each(items.tags) WHERE ${mayLeave}
       GROUP BY value HAVING count(*) >= ${leastShared} ORDER BY count DESC, value LIMIT ${maxTags}`
    )
    const sources = this.counted(
      `SELECT source AS name, count(*) AS count FROM items WHERE ${mayLeave} AND source <> ''
       GROUP BY source HAVING count(*) >= ${leastShared} ORDER BY count DESC, source LIMIT ${maxSources}`
    )
    const { first } = this.db.prepare(`SELECT min(created_at) AS first FROM items WHERE ${mayLeave}`).get() as { first: number }
    return {
      total: this.total(),
      saving_since: new Date(first).toString().slice(4, 15),
      kinds,
      common_tags: tags,
      common_colours: this.colors(),
      from: sources,
      styles: this.styles().slice(0, maxStyles).map(({ name, description, count, colors }) => ({
        name,
        description: description || undefined,
        count,
        colours: colors.map(colorName)
      })),
      boards: Object.fromEntries(this.boards().slice(0, maxBoards).map(({ name, count }) => [name, count]))
    }
  }

  private colors(): Record<string, number> {
    const palettes = this.db.prepare(`SELECT palette FROM items WHERE ${mayLeave} AND palette <> '[]'`).all() as { palette: string }[]
    const counts = new Map<string, number>()
    for (const { palette } of palettes) {
      const names = (JSON.parse(palette) as string[]).slice(0, leadingColors).map(colorName)
      for (const name of new Set(names)) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return Object.fromEntries([...counts].sort((one, other) => other[1] - one[1]).slice(0, maxColors))
  }

  private counted(sql: string): Record<string, number> {
    const rows = this.db.prepare(sql).all() as { name: string; count: number }[]
    return Object.fromEntries(rows.map(({ name, count }) => [name, count]))
  }
}
