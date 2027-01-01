import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { screenshotTitle } from '@shared/screenshot-names'
import type { HexColor, TakenWords } from '@shared/types'
import type { AgentChanges } from './agent-changes'
import type { WordsOfItem } from './chat/changes'
import type { Chats } from './chat/chats'
import { transaction } from './database'
import { makeNamesPlain, markName } from './groupnames'
import { groupTables, storedNotice, type StoredNotice } from './hidenotice'
import type { ItemRow, Library } from './library'
import type { Styles } from './styles'
import { tellingWords } from './writers'

interface HidingParts {
  db: DatabaseSync
  library: Library
  agentChanges: AgentChanges
  chats: Chats
  styles: Styles
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
}

type Taken = StoredNotice['taken']
type Tells = (text: string) => boolean
type ItemWords = Pick<TakenWords, 'kind' | 'words'>

const learned = ['views', 'index_work', 'embeddings']
const everydayFrom = 5
const wholeWordBelow = 4
const plainTitles: Record<ItemRow['type'], string> = {
  image: 'Picture', component: 'Component', video: 'Video', sound: 'Sound', music: 'Music', colour: 'Colour', link: 'Link', note: 'Note', file: 'File'
}

export class Hiding {
  constructor(private readonly parts: HidingParts) {}

  forget(row: ItemRow, picture: string, palette: HexColor[] | null): void {
    const { db, library, startingAiState } = this.parts
    const hidesPart = library.markups.hidesPart(row.seq)
    const earlier = storedNotice(row)
    for (const table of learned) db.prepare(`DELETE FROM ${table} WHERE item_seq = ?`).run(row.seq)
    db.prepare('DELETE FROM picture_texts WHERE item_seq = ? AND picture = ?').run(row.seq, picture)
    library.applyChanges(row.seq, {
      hides_part: hidesPart ? 1 : 0,
      ...(hidesPart ? this.withoutWords(row, earlier) : { hide_notice: earlier.taken.length ? noticeWith({ ...earlier, groups: [], items: [] }) : '' }),
      summary: '',
      readable_text: '',
      local_text: library.pictureWords(row.seq),
      text_version: row.text_version + 1,
      ...(palette && { palette: JSON.stringify(palette) }),
      ...(!row.is_private && startingAiState())
    })
  }

  putBack(itemId: string, takenId: string): void {
    const { db, library } = this.parts
    const row = library.visibleRow(itemId)
    const notice = storedNotice(row)
    const found = notice.taken.find(({ id }) => id === takenId)
    if (!found) return
    const { kind, words, ownerId } = found
    notice.taken = notice.taken.filter(({ id }) => id !== takenId)
    transaction(db, () => {
      if (kind === 'board' || kind === 'style') {
        db.prepare(`UPDATE ${groupTables[kind]} SET name = ? WHERE id = ?`).run(words[0], ownerId)
        markName(db, groupTables[kind], ownerId, 'person', [])
        notice.groups.push({ kind, id: ownerId })
      } else {
        const owner = ownerId ? library.row(ownerId) : row
        if (owner) library.applyChanges(owner.seq, { ...withWords(owner, { kind, words }), text_version: owner.text_version + 1 })
        if (ownerId && !notice.items.includes(ownerId)) notice.items.push(ownerId)
      }
      library.applyChanges(row.seq, { hide_notice: noticeWith(notice) })
    })
  }

  private withoutWords(row: ItemRow, earlier: StoredNotice): Partial<ItemRow> {
    const { db, library, agentChanges, chats, styles } = this.parts
    const keepsTitle = Boolean(row.title_edited) && row.title_by === 'person'
    const keepsNote = row.note_by === 'person'
    const own = listed(row.own_tags)
    const otherTags = listed(row.tags).filter((tag) => !own.includes(tag))
    const now = { title: keepsTitle ? row.title : plainTitle(row), note: keepsNote ? row.note : '', tags: own }
    const tells = this.tellsOf(row.seq, [keepsTitle ? '' : row.title, keepsNote ? '' : row.note, ...otherTags, row.summary, row.readable_text, row.local_text])
    const taken: Taken = []
    const take = (ownerId: string, kind: TakenWords['kind'], words: string[]) => taken.push({ id: randomUUID(), kind, words, ownerId })
    if (row.title_edited && !keepsTitle && row.title_by !== 'ai') take('', 'title', [row.title])
    const unsure = otherTags.filter((tag) => listed(row.unsure_tags).includes(tag))
    if (unsure.length) take('', 'tags', unsure)
    if (!keepsNote && row.note_by !== 'ai' && row.note.trim()) take('', 'note', [row.note])

    const groups = [...earlier.groups]
    const renamed = (['board', 'style'] as const).flatMap((kind) => {
      const names = makeNamesPlain(db, groupTables[kind], row, tells)
      for (const { id, before } of names.renamed) take(id, kind, [before])
      for (const id of names.stillShared) if (!groups.some((group) => group.id === id)) groups.push({ kind, id })
      return names.renamed
    })
    const items = new Map<string, WordsOfItem>([[row.id, { was: wordsIn(row), now }]])
    const typedOn = new Set(earlier.items)
    for (const other of this.otherItems(row.seq)) {
      const gone = agentWords(other, tells)
      for (const { kind, words } of gone) take(other.id, kind, words)
      if (gone.length) items.set(other.id, { was: wordsIn(other), now: this.takeFrom(other, gone) })
      if (other.binned_at === null && this.typedWords(other, gone).some(tells)) typedOn.add(other.id)
    }
    const gone = { items, renamed, tells }
    agentChanges.forgetWords(gone)
    chats.forget(gone)
    styles.forget(row)
    return {
      title: now.title, title_edited: keepsTitle ? 1 : 0, title_by: keepsTitle ? 'person' : 'ai',
      note: now.note, note_by: 'person',
      tags: row.own_tags, tags_edited: 0, unsure_tags: '[]', agent_tags: '[]',
      hide_notice: noticeWith({
        taken: [...earlier.taken, ...taken], groups, items: [...typedOn],
        hasTellingLink: earlier.hasTellingLink || tells(library.rowBySeq(row.seq)!.url)
      })
    }
  }

  private tellsOf(seq: number, texts: readonly string[]): Tells {
    const forgotten = tellingWords(texts.join(' '))
    const shownByOthers = this.parts.db.prepare('SELECT count(*) AS count FROM (SELECT 1 FROM shared_words WHERE shared_words MATCH ? AND rowid <> ? LIMIT ?)')
    const isEveryday = (word: string) => {
      const { count } = shownByOthers.get(`{summary readable_text} : "${word}"${word.length < wholeWordBelow ? '' : ' *'}`, seq, everydayFrom) as { count: number }
      return count === everydayFrom
    }
    return (text) => [...tellingWords(text)].some((word) => {
      if (!forgotten.has(word)) return false
      if (!isEveryday(word)) return true
      forgotten.delete(word)
      return false
    })
  }

  private otherItems(seq: number): ItemRow[] {
    return this.parts.db
      .prepare(
        `SELECT * FROM items WHERE seq <> ? AND (title_edited = 1 OR note <> '' OR own_tags <> '[]' OR unsure_tags <> '[]' OR agent_tags <> '[]'
           OR seq IN (SELECT item_seq FROM markups)) ORDER BY seq`
      )
      .all(seq) as unknown as ItemRow[]
  }

  private takeFrom(row: ItemRow, gone: readonly ItemWords[]): WordsOfItem['now'] {
    const { library, startingAiState } = this.parts
    const kinds = new Set(gone.map(({ kind }) => kind))
    const goneTags = new Set(gone.flatMap(({ kind, words }) => (kind === 'tags' ? words : [])))
    const without = (list: string) => JSON.stringify(listed(list).filter((tag) => !goneTags.has(tag)))
    library.applyChanges(row.seq, {
      ...(kinds.has('title') && { title: plainTitle(row), title_edited: 0, title_by: 'ai', ...(!row.is_private && row.ai === 'ready' && startingAiState()) }),
      ...(kinds.has('note') && { note: '', note_by: 'person' }),
      ...(goneTags.size > 0 && { tags: without(row.tags), agent_tags: without(row.agent_tags) }),
      text_version: row.text_version + 1
    })
    return wordsIn(library.rowBySeq(row.seq)!)
  }

  private typedWords(row: ItemRow, gone: readonly ItemWords[]): string[] {
    const isTaken = (kind: TakenWords['kind']) => gone.some((words) => words.kind === kind)
    return [
      row.title_edited && !isTaken('title') ? row.title : '', isTaken('note') ? '' : row.note,
      ...listed(row.own_tags), ...listed(row.unsure_tags).filter((tag) => listed(row.tags).includes(tag)), this.parts.library.markups.writtenOn(row.seq)
    ].filter(Boolean)
  }
}

const listed = (tags: string): string[] => JSON.parse(tags) as string[]
const noticeWith = (notice: StoredNotice): string => JSON.stringify(notice)
const wordsIn = ({ title, note, tags }: ItemRow): WordsOfItem['now'] => ({ title, note, tags: listed(tags) })

function agentWords(row: ItemRow, tells: Tells): ItemWords[] {
  const isByAgent = (by: ItemRow['note_by']) => by === 'ai' || by === 'mixed'
  const tags = listed(row.agent_tags).filter((tag) => listed(row.tags).includes(tag) && tells(tag))
  return [
    ...(row.title_edited && isByAgent(row.title_by) && tells(row.title) ? [{ kind: 'title' as const, words: [row.title] }] : []),
    ...(tags.length ? [{ kind: 'tags' as const, words: tags }] : []),
    ...(isByAgent(row.note_by) && tells(row.note) ? [{ kind: 'note' as const, words: [row.note] }] : [])
  ]
}

function withWords(row: ItemRow, { kind, words }: ItemWords): Partial<ItemRow> {
  const withTags = (list: string) => JSON.stringify([...new Set([...listed(list), ...words])])
  if (kind === 'title') return { title: words[0], title_edited: 1, title_by: 'person' }
  if (kind === 'tags') return { tags: withTags(row.tags), own_tags: withTags(row.own_tags) }
  return { note: [words[0], row.note].filter(Boolean).join('\n\n'), note_by: row.note && row.note_by !== 'person' ? 'mixed' : 'person' }
}

function plainTitle({ type, title, file_name }: ItemRow): string {
  return title === screenshotTitle ? title : file_name || plainTitles[type]
}
