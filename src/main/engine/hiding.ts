import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { screenshotTitle } from '@shared/screenshot-names'
import type { HexColor, TakenWords } from '@shared/types'
import type { AgentChanges } from './agent-changes'
import type { WordsOfItem } from './chat/changes'
import type { Chats } from './chat/chats'
import { transaction } from './database'
import { makeNamesPlain, markName, nameWriterOf } from './groupnames'
import { storedNotice, type StoredNotice } from './hidenotice'
import type { ItemRow, Library } from './library'
import { ForgottenWords } from './sharedwords'
import type { Styles } from './styles'
import { addTaken, groupTables, removeTaken, replaced, takenFor, takenWith } from './takenwords'

interface HidingParts {
  db: DatabaseSync
  library: Library
  agentChanges: AgentChanges
  chats: Chats
  styles: Styles
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
}

type Tells = (text: string) => boolean
type ItemWords = Pick<TakenWords, 'kind' | 'words'>
type OtherRow = Pick<ItemRow, typeof otherFields[number]>

const otherFields = [
  'seq', 'id', 'type', 'title', 'title_edited', 'title_by', 'note', 'note_by', 'tags', 'own_tags', 'unsure_tags', 'agent_tags', 'file_name', 'is_private', 'ai', 'text_version', 'binned_at'
] as const
const learned = ['views', 'index_work', 'embeddings']
const plainTitles: Record<ItemRow['type'], string> = {
  image: 'Picture', component: 'Component', video: 'Video', sound: 'Sound', music: 'Music', colour: 'Colour', link: 'Link', note: 'Note', file: 'File'
}

export class Hiding {
  constructor(private readonly parts: HidingParts) {}

  forget(row: ItemRow, picture: string, palette: HexColor[] | null): void {
    const { db, library, startingAiState } = this.parts
    const hidesPart = library.markups.hidesPart(row.seq)
    const earlier = storedNotice(row)
    const isRead = (picture === '' && (row.ai === 'ready' || row.summary + row.readable_text !== ''))
      || db.prepare('SELECT 1 FROM picture_texts WHERE item_seq = ? AND picture = ?').get(row.seq, picture) !== undefined
    if (isRead) earlier.readPictures.push(picture)
    if (!earlier.readPictures.includes(picture)) earlier.isUnread = true
    for (const table of learned) db.prepare(`DELETE FROM ${table} WHERE item_seq = ?`).run(row.seq)
    db.prepare('DELETE FROM picture_texts WHERE item_seq = ? AND picture = ?').run(row.seq, picture)
    library.applyChanges(row.seq, {
      hides_part: hidesPart ? 1 : 0,
      ...(hidesPart ? this.withoutWords(row, earlier) : { hide_notice: takenFor(db, row.id).length ? noticeWith(storedNotice({ hide_notice: '' })) : '' }),
      summary: '',
      readable_text: '',
      local_text: library.pictureWords(row.seq),
      text_version: row.text_version + 1,
      ...(palette && { palette: JSON.stringify(palette) }),
      ...(!row.is_private && startingAiState())
    })
  }

  putBack(takenId: string): string {
    const { db, library } = this.parts
    const found = takenWith(db, takenId)
    if (!found) return ''
    const { kind, words, ownerId, hiddenId } = found
    return transaction(db, () => {
      const typedInstead = this.typedNow(found)
      removeTaken(db, takenId)
      if (typedInstead) addTaken(db, replaced, { id: randomUUID(), ownerId, kind, words: [typedInstead] })
      if (kind === 'board' || kind === 'style') {
        db.prepare(`UPDATE ${groupTables[kind]} SET name = ? WHERE id = ?`).run(words[0], ownerId)
        markName(db, groupTables[kind], ownerId, 'person', [])
      } else {
        const owner = library.row(ownerId)!
        library.applyChanges(owner.seq, { ...withWords(owner, { kind, words }), text_version: owner.text_version + 1 })
      }
      const hidden = library.row(hiddenId)
      if (!hidden?.hide_notice || ownerId === hiddenId) return typedInstead
      const notice = storedNotice(hidden)
      if (kind === 'board' || kind === 'style') notice.groups.push({ kind, id: ownerId })
      else if (!notice.items.includes(ownerId)) notice.items.push(ownerId)
      library.applyChanges(hidden.seq, { hide_notice: noticeWith(notice) })
      return typedInstead
    })
  }

  private typedNow({ kind, words, ownerId, ownerName }: TakenWords): string {
    const { db, library } = this.parts
    if (ownerName === words[0]) return ''
    if (kind === 'board' || kind === 'style') return nameWriterOf(db, groupTables[kind], ownerId).name_by === 'ai' ? '' : ownerName
    const row = kind === 'title' ? library.row(ownerId) : null
    return row?.title_edited && row.title_by !== 'ai' ? row.title : ''
  }

  private withoutWords(row: ItemRow, earlier: StoredNotice): Partial<ItemRow> {
    const { db, library, agentChanges, chats, styles } = this.parts
    const keepsTitle = Boolean(row.title_edited) && row.title_by === 'person'
    const keepsNote = row.note_by === 'person'
    const own = listed(row.own_tags)
    const otherTags = listed(row.tags).filter((tag) => !own.includes(tag))
    const now = { title: keepsTitle ? row.title : plainTitle(row), note: keepsNote ? row.note : '', tags: own }
    const words = new ForgottenWords(db, row.seq, [keepsTitle ? '' : row.title, keepsNote ? '' : row.note, ...otherTags, row.summary, row.readable_text, row.local_text])
    const { tells } = words
    const take = (ownerId: string, kind: TakenWords['kind'], taken: string[]) => addTaken(db, row.id, { id: randomUUID(), kind, words: taken, ownerId })
    if (row.title_edited && !keepsTitle && row.title_by !== 'ai') take(row.id, 'title', [row.title])
    const unsure = otherTags.filter((tag) => listed(row.unsure_tags).includes(tag))
    if (unsure.length) take(row.id, 'tags', unsure)
    if (!keepsNote && row.note_by !== 'ai' && row.note.trim()) take(row.id, 'note', [row.note])

    const groups = [...earlier.groups]
    const renamed = (['board', 'style'] as const).flatMap((kind) => {
      const names = makeNamesPlain(db, groupTables[kind], row, tells)
      for (const { id, before } of names.renamed) take(id, kind, [before])
      for (const id of names.stillShared) if (!groups.some((group) => group.id === id)) groups.push({ kind, id })
      for (const name of names.left) words.leave(name)
      return names.renamed
    })
    const items = new Map<string, WordsOfItem>([[row.id, { was: wordsIn(row), now }]])
    const typedOn = new Set(earlier.items)
    for (const other of this.otherItems(row.seq)) {
      const gone = agentWords(other, tells)
      for (const { kind, words } of gone) take(other.id, kind, words)
      if (gone.length) items.set(other.id, { was: wordsIn(other), now: this.takeFrom(other, gone) })
      if (other.binned_at !== null) continue
      const { typed, notTyped } = this.wordsLeftOn(other, gone)
      if (typed.some(tells)) typedOn.add(other.id)
      for (const text of [...typed.filter((text) => !tells(text)), ...notTyped]) words.leave(text)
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
        ...earlier, left: words.left(earlier.left), groups, items: [...typedOn],
        hasTellingLink: earlier.hasTellingLink || tells(library.rowBySeq(row.seq)!.url)
      })
    }
  }

  private otherItems(seq: number): OtherRow[] {
    return this.parts.db.prepare(`SELECT ${otherFields.join(', ')} FROM items WHERE seq <> ? ORDER BY seq`).all(seq) as unknown as OtherRow[]
  }

  private takeFrom(row: OtherRow, gone: readonly ItemWords[]): WordsOfItem['now'] {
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

  private wordsLeftOn(row: OtherRow, gone: readonly ItemWords[]): { typed: string[]; notTyped: string[] } {
    const goneWords = (kind: TakenWords['kind']) => gone.find((words) => words.kind === kind)?.words ?? []
    const tags = listed(row.tags).filter((tag) => !goneWords('tags').includes(tag))
    const typedTags = [...listed(row.own_tags), ...listed(row.unsure_tags)]
    const title = goneWords('title').length ? '' : row.title
    const note = goneWords('note').length ? '' : row.note
    const isTyped = (by: ItemRow['note_by']) => by === 'person' || by === 'unknown'
    const isTypedTitle = row.title_edited === 1 && isTyped(row.title_by)
    return {
      typed: [isTypedTitle ? title : '', isTyped(row.note_by) ? note : '', tags.filter((tag) => typedTags.includes(tag)).join(' '), this.parts.library.markups.writtenOn(row.seq)],
      notTyped: [isTypedTitle ? '' : title, isTyped(row.note_by) ? '' : note, tags.filter((tag) => !typedTags.includes(tag)).join(' ')]
    }
  }
}

const listed = (tags: string): string[] => JSON.parse(tags) as string[]
const noticeWith = (notice: StoredNotice): string => JSON.stringify(notice)
const wordsIn = ({ title, note, tags }: OtherRow): WordsOfItem['now'] => ({ title, note, tags: listed(tags) })

function agentWords(row: OtherRow, tells: Tells): ItemWords[] {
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

function plainTitle({ type, title, file_name }: OtherRow): string {
  return title === screenshotTitle ? title : file_name || plainTitles[type]
}
