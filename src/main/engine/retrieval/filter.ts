import type { Query } from '@shared/types'
import { mayLeave } from '../library'
import { normalizeTag } from '../text'

export type Audience = 'person' | 'outside'

export interface Wanted extends Query {
  savedAfter?: number
  savedBefore?: number
}

export interface Filter {
  audience: Audience
  newestFirst: string
  where: string
  values: (string | number)[]
}

export function filterFor(wanted: Wanted, audience: Audience): Filter {
  const isInBin = audience === 'person' && wanted.isInBin
  const conditions = [audience === 'outside' ? mayLeave : isInBin ? 'binned_at IS NOT NULL' : 'binned_at IS NULL']
  const values: (string | number)[] = []
  const need = (condition: string, value: string | number) => {
    conditions.push(condition)
    values.push(value)
  }
  if (wanted.type) need('type = ?', wanted.type)
  if (wanted.types?.length) need('type IN (SELECT value FROM json_each(?))', JSON.stringify(wanted.types))
  if (wanted.tag) need('EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)', normalizeTag(wanted.tag))
  if (wanted.boardId) need('seq IN (SELECT item_seq FROM placements WHERE board_id = ?)', wanted.boardId)
  if (wanted.styleId) need('seq IN (SELECT item_seq FROM style_items WHERE style_id = ?)', wanted.styleId)
  if (wanted.savedAfter !== undefined) need('created_at >= CAST(? AS INTEGER)', String(wanted.savedAfter))
  if (wanted.savedBefore !== undefined) need('created_at < CAST(? AS INTEGER)', String(wanted.savedBefore))
  return { audience, newestFirst: `${isInBin ? 'binned_at' : 'created_at'} DESC, seq DESC`, where: conditions.join(' AND '), values }
}
