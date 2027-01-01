import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatChange, ChatSubject, ItemPatch, Placement } from '@shared/types'
import type { Boards } from '../boards'
import { nameWriterOf, putNameWriter, type NameWriter, type PlainName } from '../groupnames'
import { groupTables } from '../hidenotice'
import type { ItemRow, Library, Written } from '../library'
import type { Styles } from '../styles'
import { normalizeTags } from '../text'
import type { Overview } from './overview'

type GroupKind = ChatSubject['kind']
type Edit = Pick<ItemPatch, 'title' | 'note' | 'tags'>
type Field = keyof Edit

type Added = { what: 'added'; group: ChatSubject; isNew: boolean; itemIds: string[] }
type Removed = { what: 'removed'; group: ChatSubject; itemIds: string[]; placements: Placement[] }
type Renamed = { what: 'renamed'; group: ChatSubject; before: string; askedAs?: string; was?: NameWriter }
type Edited = { what: 'edited'; edits: { itemId: string; before: Edit; after: Edit; was?: Partial<Written> }[] }
type Change = Added | Removed | Renamed | Edited

export type ChangeRecord = Change & { id: string; isUndone: boolean }

export interface PastCall {
  id: string
  name: string
  input: Record<string, unknown>
  done: string
}

interface ChangesParts {
  db: DatabaseSync
  library: Library
  boards: Boards
  styles: Styles
  overview: Overview
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
  changed(): void
}

const maxNoteLength = 5000
const fields: readonly Field[] = ['title', 'note', 'tags']
export const things = (count: number) => (count === 1 ? '1 thing' : `${count} things`)
const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

export class LibraryChanges {
  constructor(private readonly parts: ChangesParts) {}

  add(kind: GroupKind, name: string, itemIds: readonly string[]): ChangeRecord | null {
    return this.addResolved(kind, name, itemIds, this.groupNamed(kind, name))
  }

  addResolved(kind: GroupKind, name: string, itemIds: readonly string[], known: ChatSubject | null): ChangeRecord | null {
    const groups = this.groupsOf(kind)
    if (!known) {
      const made = groups.create(name, itemIds, 'ai')
      return this.record({ what: 'added', group: { kind, id: made.id, name: made.name }, isNew: true, itemIds: [...itemIds] })
    }
    const inside = new Set(groups.itemIds(known.id))
    const missing = itemIds.filter((id) => !inside.has(id))
    if (!missing.length) return null
    groups.add(known.id, missing)
    return this.record({ what: 'added', group: known, isNew: false, itemIds: missing })
  }

  remove(group: ChatSubject, itemIds: readonly string[]): ChangeRecord | null {
    const groups = this.groupsOf(group.kind)
    const inside = new Set(groups.itemIds(group.id))
    const leaving = itemIds.filter((id) => inside.has(id))
    if (!leaving.length) return null
    const placed = group.kind === 'board' ? this.parts.boards.detail(group.id)!.placements : []
    groups.remove(group.id, leaving)
    return this.record({ what: 'removed', group, itemIds: leaving, placements: placed.filter(({ itemId }) => leaving.includes(itemId)) })
  }

  rename(group: ChatSubject, name: string): ChangeRecord | null {
    const groups = this.groupsOf(group.kind)
    const before = groups.nameOf(group.id)!
    const was = this.nameWriter(group)
    groups.rename(group.id, name, 'ai')
    const now = groups.nameOf(group.id)!
    return now === before ? null : this.record({ what: 'renamed', group: { ...group, name: now }, before, askedAs: group.name, was })
  }

  edit(itemIds: readonly string[], { title, note }: Pick<Edit, 'title' | 'note'>, tags: { added: string[]; removed: string[] }): ChangeRecord | null {
    const added = normalizeTags(tags.added)
    const removed = new Set(normalizeTags(tags.removed))
    const { library, startingAiState } = this.parts
    const edits = library.visibleItems(itemIds).flatMap((item) => {
      const row = library.visibleRow(item.id)
      library.edit(item.id, { title, note: note?.slice(0, maxNoteLength), tags: [...item.tags, ...added].filter((tag) => !removed.has(tag)) }, startingAiState(), 'ai')
      const now = library.item(item.id)!
      const changed = fields.filter((field) => !isSame(item[field], now[field]))
      return changed.length ? [{ itemId: item.id, before: only(changed, item), after: only(changed, now), was: writtenIn(row) }] : []
    })
    return edits.length ? this.record({ what: 'edited', edits }) : null
  }

  undo(change: ChangeRecord): void {
    const isForgotten = change.what === 'edited' ? change.edits.every(({ before }) => !Object.keys(before).length) : change.what === 'renamed' && change.before === change.group.name
    if (isForgotten) throw new Error('This change can not be undone any more.')
    if (change.what === 'edited') this.undoEdits(change)
    else if (this.groupsOf(change.group.kind).nameOf(change.group.id) !== undefined) this.undoInGroup(change)
    this.parts.changed()
  }

  withoutWords(change: ChangeRecord, gone: Forgotten): ChangeRecord {
    return change.what === 'edited' ? this.withoutEdits(change, gone) : this.withoutNames(change, gone)
  }

  groupNamed(kind: GroupKind, name: string): ChatSubject | null {
    const { overview } = this.parts
    const wanted = name.trim().toLowerCase()
    const shared = kind === 'board' ? overview.boards() : overview.styles()
    const found = [...shared, ...this.groupsOf(kind).list()].find((group) => group.name.toLowerCase() === wanted)
    return found ? { kind, id: found.id, name: found.name } : null
  }

  shown(change: ChangeRecord): ChatChange {
    const { id, isUndone } = change
    if (change.what === 'edited') return { id, isUndone, text: sentence(change), group: null }
    const name = this.groupsOf(change.group.kind).nameOf(change.group.id)
    const group = name === undefined ? null : { ...change.group, name }
    return { id, isUndone, group, text: sentence(change.what === 'renamed' || !group ? change : { ...change, group }) }
  }

  pastCalls(changes: readonly ChangeRecord[], nameOf: (itemId: string) => string): PastCall[] {
    const whole = changes.filter((change) => change.what !== 'edited' || change.edits.every(({ before, after }) => Object.keys(after).every((field) => field in before)))
    return this.mayBeTold(whole).map((change) => ({ id: change.id, ...callFor(change, nameOf), done: told(change) }))
  }

  toldToAi(changes: readonly ChangeRecord[]): string[] {
    return this.mayBeTold(changes).map(told)
  }

  private mayBeTold(changes: readonly ChangeRecord[]): ChangeRecord[] {
    const { library, overview } = this.parts
    const known = new Set([...overview.boards(), ...overview.styles()].map(({ id }) => id))
    return changes.filter((change) => {
      if (change.what === 'renamed') return known.has(change.group.id)
      return library.mayAllLeave(change.what === 'edited' ? change.edits.map(({ itemId }) => itemId) : change.itemIds)
    })
  }

  private withoutEdits(change: Edited & ChangeRecord, { items, tells }: Forgotten): ChangeRecord {
    const edits = change.edits.map((edit) => {
      const { itemId, before, after } = edit
      if (!items.has(itemId) && !tells(wordsIn(before)) && !tells(wordsIn(after))) return edit
      const row = this.parts.library.row(itemId)
      const current = row ? { title: row.title, note: row.note, tags: JSON.parse(row.tags) as string[] } : {}
      const words = items.get(itemId) ?? { was: current, now: current }
      return { itemId, before: ownWords(edit, words), after: only(fields.filter((field) => field in after && field in words.now), words.now), was: {} }
    })
    return { ...change, edits }
  }

  private withoutNames(change: (Added | Removed | Renamed) & ChangeRecord, { renamed, tells }: Forgotten): ChangeRecord {
    const { group } = change
    const plain = renamed.find(({ id }) => id === group.id)
    const names = change.what === 'renamed' ? [group.name, change.before, change.askedAs ?? ''] : [group.name]
    if (!plain && !names.some(tells)) return change
    const name = this.groupsOf(group.kind).nameOf(group.id) ?? (group.kind === 'board' ? 'Board' : 'Style')
    if (change.what !== 'renamed') return { ...change, group: { ...group, name } }
    const mayGoBack = change.was?.name_by === 'person' && group.name === (plain?.before ?? name)
    return { ...change, group: { ...group, name }, before: mayGoBack ? change.before : name, askedAs: name }
  }

  private undoInGroup(change: Added | Removed | Renamed): void {
    const { library, boards } = this.parts
    const { kind, id, name } = change.group
    const groups = this.groupsOf(kind)
    if (change.what === 'renamed') {
      if (groups.nameOf(id) !== name) return
      groups.rename(id, change.before, 'person')
      if (change.was) putNameWriter(this.parts.db, groupTables[kind], id, change.was)
    } else if (change.what === 'added') {
      groups.remove(id, change.itemIds)
      if (change.isNew && !groups.itemIds(id).length) groups.delete(id)
    } else {
      groups.add(id, library.visibleItems(change.itemIds).map((item) => item.id))
      if (kind === 'board') boards.setPlacements(id, change.placements)
    }
  }

  private undoEdits({ edits }: Edited): void {
    const { library } = this.parts
    for (const { itemId, before, after, was = {} } of edits) {
      const item = library.item(itemId)
      const back = item ? fields.filter((field) => field in before && isSame(item[field], after[field])) : []
      if (back.length) library.putBack(itemId, only(back, before), was)
    }
  }

  private nameWriter({ kind, id }: ChatSubject): NameWriter {
    return nameWriterOf(this.parts.db, groupTables[kind], id)
  }

  private record(change: Change): ChangeRecord {
    this.parts.changed()
    return { ...change, id: randomUUID(), isUndone: false }
  }

  private groupsOf(kind: GroupKind): Boards | Styles {
    return kind === 'board' ? this.parts.boards : this.parts.styles
  }
}

function only(wanted: readonly Field[], from: Edit): Edit {
  return Object.fromEntries(wanted.map((field) => [field, from[field]]))
}

function writtenIn({ title_edited, title_by, note_by, tags_edited, own_tags, unsure_tags, agent_tags }: ItemRow): Written {
  return { title_edited, title_by, note_by, tags_edited, own_tags, unsure_tags, agent_tags }
}

export interface WordsOfItem {
  was: Edit
  now: Edit
}

export interface Forgotten {
  items: ReadonlyMap<string, WordsOfItem>
  renamed: PlainName[]
  tells(text: string): boolean
}

const wordsIn = ({ title, note, tags }: Edit): string => [title, note, ...(tags ?? [])].filter(Boolean).join(' ')

function ownWords({ before, after, was }: Edited['edits'][number], words: WordsOfItem): Edit {
  const own: Edit = {
    ...(was?.title_edited && was.title_by === 'person' && { title: before.title }),
    ...(was?.note_by === 'person' && { note: before.note }),
    ...(was?.own_tags !== undefined && { tags: JSON.parse(was.own_tags) as string[] })
  }
  const canGoBack = (field: Field) => field in before && field in own && isSame(after[field], words.was[field]) && !isSame(own[field], words.now[field])
  return only(fields.filter(canGoBack), own)
}

function told(change: ChangeRecord): string {
  const text = change.what === 'renamed' ? `Renamed a ${change.group.kind} to ${change.group.name}` : sentence(change)
  return change.isUndone ? `${text} (the person undid this)` : text
}

function callFor(change: Change, nameOf: (itemId: string) => string): Pick<PastCall, 'name' | 'input'> {
  if (change.what === 'edited') {
    const { before, after } = change.edits[0]
    const added = after.tags?.filter((tag) => !before.tags!.includes(tag))
    const removed = before.tags?.filter((tag) => !after.tags!.includes(tag))
    const items = change.edits.map(({ itemId }) => nameOf(itemId))
    return { name: 'edit_items', input: { items, title: after.title, note: after.note, add_tags: added, remove_tags: removed } }
  }
  const { kind, name } = change.group
  if (change.what === 'renamed') return { name: 'rename_group', input: { kind, name: change.askedAs ?? name, new_name: name } }
  return { name: change.what === 'added' ? 'add_to_group' : 'remove_from_group', input: { kind, name, items: change.itemIds.map(nameOf) } }
}

export function sentence(change: Change): string {
  if (change.what === 'edited') {
    const changed = fields.filter((field) => change.edits.some(({ after }) => field in after))
    return `Changed the ${changed.join(' and ')} of ${things(change.edits.length)}`
  }
  const { kind, name } = change.group
  if (change.what === 'renamed') return `Renamed ${change.before} to ${name}`
  const count = things(change.itemIds.length)
  if (change.what === 'removed') return `Removed ${count} from ${name}`
  if (!change.isNew) return `Added ${count} to ${name}`
  return `Made the ${kind} ${name}${change.itemIds.length ? ` with ${count}` : ''}`
}
