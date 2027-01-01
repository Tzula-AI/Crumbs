import type { DatabaseSync } from 'node:sqlite'
import { screenshotTitle } from '@shared/screenshot-names'
import type { HexColor } from '@shared/types'
import type { AgentChanges } from './agent-changes'
import type { Chats } from './chat/chats'
import type { ItemRow, Library } from './library'
import type { Styles } from './styles'

interface HidingParts {
  db: DatabaseSync
  library: Library
  agentChanges: AgentChanges
  chats: Chats
  styles: Styles
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
}

interface Written {
  title: string | null
  tags: string | null
}

const learned = ['views', 'index_work', 'embeddings']
const writtenByAi = `WITH edits AS (
    SELECT edit.value AS edit FROM agent_changes, json_each(change, '$.edits') AS edit
    UNION ALL SELECT edit.value FROM chat_messages, json_each(changes) AS made, json_each(made.value, '$.edits') AS edit
  ), written AS (
    SELECT edit ->> '$.itemId' AS item_id, edit -> '$.before' AS words FROM edits
    UNION ALL SELECT edit ->> '$.itemId', edit -> '$.after' FROM edits
    UNION ALL SELECT change ->> '$.itemId', json_object('title', change ->> '$.title', 'tags', json(change ->> '$.tags'))
      FROM agent_changes WHERE change ->> '$.what' = 'saved'
  )
  SELECT words ->> '$.title' AS title, words ->> '$.tags' AS tags FROM written WHERE item_id = ?`

export class Hiding {
  constructor(private readonly parts: HidingParts) {}

  forget(row: ItemRow, picture: string, palette: HexColor[] | null): void {
    const { db, library, agentChanges, chats, styles, startingAiState } = this.parts
    const byAi = db.prepare(writtenByAi).all(row.id) as unknown as Written[]
    const isOwnTitle = row.title_edited && !byAi.some(({ title }) => title === row.title)
    const isOwnTags = row.tags_edited && !byAi.some(({ tags }) => tags !== null && JSON.stringify(JSON.parse(tags)) === row.tags)
    for (const table of learned) db.prepare(`DELETE FROM ${table} WHERE item_seq = ?`).run(row.seq)
    db.prepare('DELETE FROM picture_texts WHERE item_seq = ? AND picture = ?').run(row.seq, picture)
    library.applyChanges(row.seq, {
      hides_part: library.markups.hidesPart(row.seq) ? 1 : 0,
      summary: '',
      readable_text: '',
      local_text: library.pictureWords(row.seq),
      text_version: row.text_version + 1,
      ...(palette && { palette: JSON.stringify(palette) }),
      ...(!isOwnTitle && { title: plainTitle(row), title_edited: 0 }),
      ...(!isOwnTags && { tags: '[]', tags_edited: 0 }),
      ...(!row.is_private && startingAiState())
    })
    agentChanges.forget([row.id])
    chats.forget(row.id)
    styles.forget(row.id)
  }
}

function plainTitle({ type, title }: ItemRow): string {
  if (type === 'component') return 'Component'
  return title === screenshotTitle ? title : 'Picture'
}
