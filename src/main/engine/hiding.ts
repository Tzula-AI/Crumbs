import type { DatabaseSync } from 'node:sqlite'
import { screenshotTitle } from '@shared/screenshot-names'
import type { HexColor } from '@shared/types'
import type { AgentChanges } from './agent-changes'
import type { Chats } from './chat/chats'
import { makeNamesPlain } from './groupnames'
import type { ItemRow, Library } from './library'
import type { Styles } from './styles'
import { noneByAi, ownPart } from './writers'

interface HidingParts {
  db: DatabaseSync
  library: Library
  agentChanges: AgentChanges
  chats: Chats
  styles: Styles
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
}

const learned = ['views', 'index_work', 'embeddings']

export class Hiding {
  constructor(private readonly parts: HidingParts) {}

  forget(row: ItemRow, picture: string, palette: HexColor[] | null): void {
    const { db, library, agentChanges, chats, styles, startingAiState } = this.parts
    const ownTitle = row.title_edited ? trimmedTitle(ownPart(row.title, row.title_ai)) : ''
    const title = ownTitle || plainTitle(row)
    const note = ownPart(row.note, row.note_ai)
    const tags = JSON.parse(row.own_tags) as string[]
    const hidesPart = library.markups.hidesPart(row.seq)
    for (const table of learned) db.prepare(`DELETE FROM ${table} WHERE item_seq = ?`).run(row.seq)
    db.prepare('DELETE FROM picture_texts WHERE item_seq = ? AND picture = ?').run(row.seq, picture)
    library.applyChanges(row.seq, {
      hides_part: hidesPart ? 1 : 0,
      has_hide_notice: hidesPart ? 1 : 0,
      title, title_edited: ownTitle ? 1 : 0, title_ai: noneByAi,
      note, note_ai: noneByAi,
      tags: row.own_tags, tags_edited: 0,
      summary: '',
      readable_text: '',
      local_text: library.pictureWords(row.seq),
      text_version: row.text_version + 1,
      ...(palette && { palette: JSON.stringify(palette) }),
      ...(!row.is_private && startingAiState())
    })
    const names = [...makeNamesPlain(db, 'boards', row), ...makeNamesPlain(db, 'styles', row)]
    const gone = { itemId: row.id, now: { title, note, tags }, names }
    agentChanges.forgetWords(gone)
    chats.forget(gone)
    styles.forget(row)
  }
}

function trimmedTitle(own: string): string {
  const title = own.replace(/^[\s,;:.\-–—]+|[\s,;:\-–—]+$/g, '')
  return /[\p{L}\p{N}]/u.test(title) ? title : ''
}

function plainTitle({ type, title }: ItemRow): string {
  if (type === 'component') return 'Component'
  return title === screenshotTitle ? title : 'Picture'
}
