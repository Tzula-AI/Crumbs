import type { DatabaseSync } from 'node:sqlite'
import type { MediaExt } from '../media'

export type StageName = 'look' | 'words' | 'parts' | 'text'

export interface Stage {
  name: StageName
  version: string
}

export interface Job {
  stage: Stage
  seq: number
  id: string
  picture: string
  ext: MediaExt
  createdAt: number
}

const pictures = `SELECT seq AS from_seq, '' AS picture_key, 0 AS page_number, media_ext AS picture_ext FROM items WHERE media_ext <> '' AND type <> 'colour'
  UNION ALL SELECT item_seq, key, page, ext FROM pages`
const wholeItems = `SELECT seq AS from_seq, '' AS picture_key, 0 AS page_number, media_ext AS picture_ext FROM items`
const toRead = ({ name }: Stage) => `FROM (${name === 'text' ? wholeItems : pictures}) JOIN items ON seq = from_seq
  LEFT JOIN index_work AS work ON work.item_seq = seq AND work.stage = ? AND work.picture = picture_key
  WHERE binned_at IS NULL`
const isNew = '(work.item_seq IS NULL OR work.version <> ?)'
const isDue = `(${isNew} OR (work.state = 'waiting' AND work.tries < ? AND work.retry_at <= ?))`

export class Ledger {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number,
    private readonly retryAfterMs: readonly number[]
  ) {}

  savedAfter(time: number): number[] {
    const rows = this.db.prepare('SELECT seq FROM items WHERE created_at > ? AND binned_at IS NULL ORDER BY created_at DESC, seq DESC').all(time) as { seq: number }[]
    return rows.map(({ seq }) => seq)
  }

  next(stage: Stage, limit: number, among?: readonly number[]): Job[] {
    const only = among ? 'AND from_seq IN (SELECT value FROM json_each(?))' : ''
    const values = among ? [JSON.stringify(among)] : []
    const rows = this.db
      .prepare(
        `SELECT seq, id, picture_key AS picture, picture_ext AS ext, created_at AS createdAt ${toRead(stage)}
         AND ${isDue} ${only}
         ORDER BY seq DESC, page_number LIMIT ?`
      )
      .all(stage.name, stage.version, this.mostTries, this.now(), ...values, limit)
    return (rows as unknown as Omit<Job, 'stage'>[]).map((row) => ({ ...row, stage }))
  }

  begin({ stage, seq, picture }: Job): void {
    this.db
      .prepare(
        `INSERT INTO index_work (item_seq, stage, picture, version, state, tries) VALUES (?, ?, ?, ?, 'waiting', 1)
         ON CONFLICT DO UPDATE SET tries = CASE WHEN version = excluded.version THEN tries + 1 ELSE 1 END,
           version = excluded.version, state = 'waiting', retry_at = 0`
      )
      .run(seq, stage.name, picture, stage.version)
  }

  finish({ stage, seq, picture }: Job): void {
    this.db.prepare(`UPDATE index_work SET state = 'done', error = '' WHERE item_seq = ? AND stage = ? AND picture = ?`).run(seq, stage.name, picture)
  }

  fail({ stage, seq, picture }: Job, error: string): void {
    const key = [seq, stage.name, picture] as const
    const row = this.db.prepare('SELECT tries FROM index_work WHERE item_seq = ? AND stage = ? AND picture = ?').get(...key) as { tries: number } | undefined
    if (!row) return
    const isOver = row.tries >= this.mostTries
    this.db
      .prepare('UPDATE index_work SET state = ?, error = ?, retry_at = ? WHERE item_seq = ? AND stage = ? AND picture = ?')
      .run(isOver ? 'failed' : 'waiting', error, isOver ? 0 : this.now() + this.retryAfterMs[row.tries - 1], ...key)
  }

  giveBack({ stage, seq, picture }: Job): void {
    this.db.prepare('UPDATE index_work SET tries = tries - 1 WHERE item_seq = ? AND stage = ? AND picture = ?').run(seq, stage.name, picture)
  }

  inputOf({ stage, seq, picture }: Job): string {
    const row = this.db.prepare('SELECT input FROM index_work WHERE item_seq = ? AND stage = ? AND picture = ?').get(seq, stage.name, picture) as { input: string } | undefined
    return row?.input ?? ''
  }

  setInput({ stage, seq, picture }: Job, input: string): void {
    this.db.prepare('UPDATE index_work SET input = ? WHERE item_seq = ? AND stage = ? AND picture = ?').run(input, seq, stage.name, picture)
  }

  isUntried(stage: Stage, seq: number): boolean {
    return this.db.prepare(`SELECT 1 ${toRead(stage)} AND ${isNew} AND seq = ? LIMIT 1`).get(stage.name, stage.version, seq) !== undefined
  }

  nextRetryAt(): number | null {
    const { at } = this.db
      .prepare(`SELECT min(retry_at) AS at FROM index_work JOIN items ON seq = item_seq WHERE state = 'waiting' AND retry_at > 0 AND binned_at IS NULL`)
      .get() as { at: number | null }
    return at
  }

  itemsLeft(stages: readonly Stage[]): number {
    const left = stages.map((stage) => `SELECT seq ${toRead(stage)} AND ${isDue}`).join(' UNION ')
    const { count } = this.db
      .prepare(`SELECT count(*) AS count FROM (${left})`)
      .get(...stages.flatMap(({ name, version }) => [name, version, this.mostTries, this.now()])) as { count: number }
    return count
  }

  itemsFailed(): number {
    const { count } = this.db
      .prepare(`SELECT count(DISTINCT item_seq) AS count FROM index_work JOIN items ON seq = item_seq WHERE error <> '' AND state <> 'done' AND binned_at IS NULL`)
      .get() as { count: number }
    return count
  }

  tryFailedAgain(): void {
    this.db.prepare(`UPDATE index_work SET state = 'waiting', tries = 0, retry_at = 0 WHERE state <> 'done'`).run()
  }

  private get mostTries(): number {
    return this.retryAfterMs.length + 1
  }
}
