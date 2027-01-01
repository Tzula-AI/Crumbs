import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentActivity, ChatSubject, Item, Placement, SaveInput } from '@shared/types'
import type { Boards } from './boards'
import { sentence, things, withoutOldWords, type ChangeRecord, type Forgotten, type LibraryChanges } from './chat/changes'
import type { Overview } from './chat/overview'
import type { AgentChange, AgentChangeDone } from './contract'
import { transaction } from './database'
import type { Library, NewItem } from './library'
import type { Styles } from './styles'
import { allByAi } from './writers'

type Saved = { what: 'saved'; itemId: string; title: string; note: string; tags: string }
type Binned = { what: 'binned'; itemIds: string[]; binnedAt: number }
type Recorded = Saved | Binned | (ChangeRecord & { addedAt?: Placement[]; members?: string[] })
type Row = { id: string; created_at: number; agent: string; change: string; undone_at: number | null }
type Kind = ChatSubject['kind']

interface Parts {
  db: DatabaseSync
  library: Library
  boards: Boards
  styles: Styles
  overview: Overview
  changes: LibraryChanges
  bin(ids: string[]): number
  changed(what: Recorded['what'], undo: boolean): void
}

const unavailable = 'One or more items are not available.'
const noUndo = 'This change can no longer be undone.'

export class AgentChanges {
  constructor(private readonly parts: Parts) {}

  activity(): AgentActivity[] {
    const rows = this.parts.db.prepare('SELECT * FROM agent_changes ORDER BY rowid DESC LIMIT 20').all() as unknown as Row[]
    return rows.map(({ id, agent, created_at, change, undone_at }) => ({
      id, agent, at: created_at, text: summary(JSON.parse(change)), isUndone: undone_at !== null
    }))
  }

  save(agent: string, input: SaveInput, item: NewItem): { item: Item; changeId: string } {
    const { db, library, boards, overview } = this.parts
    checkText(input)
    if (item.is_private) throw new Error('Agents can only save shared items.')
    return transaction(db, () => {
      if (input.boardId && !overview.boards().some(({ id }) => id === input.boardId)) throw new Error('This board is not available.')
      const { id, title, note, tags } = library.insert({ ...item, title_ai: allByAi, note_ai: allByAi })
      if (input.boardId) boards.add(input.boardId, [id])
      const changeId = this.record(agent, { what: 'saved', itemId: id, title, note, tags })
      return { item: library.item(id)!, changeId }
    })
  }

  change(agent: string, request: AgentChange): AgentChangeDone | null {
    const result = transaction(this.parts.db, () => {
      const change = this.apply(request)
      if (!change) return null
      const count = change.what === 'edited' ? change.edits.length : change.what === 'renamed' ? 1 : change.itemIds.length
      return { what: change.what, done: { changeId: this.record(agent, change), text: summary(change), count } }
    })
    if (!result) return null
    this.parts.changed(result.what, false)
    return result.done
  }

  undo(id: string, forAgent: boolean): string {
    const { db, library, changes, bin } = this.parts
    const change = transaction(db, () => {
      const row = db.prepare('SELECT change FROM agent_changes WHERE id = ? AND undone_at IS NULL').get(id)
      if (!row) throw new Error(noUndo)
      const change: Recorded = JSON.parse(String(row.change))
      if (change.what === 'binned') {
        const ids = change.itemIds.filter((itemId) => library.row(itemId)?.binned_at === change.binnedAt)
        if (!ids.length) throw new Error(noUndo)
        library.setBinned(ids, null)
        if (forAgent) this.requireShared(ids)
      } else if (change.what === 'saved') {
        if (forAgent) this.requireShared([change.itemId])
        const item = library.row(change.itemId)
        if (!item || item.binned_at !== null) throw new Error(noUndo)
        const isEdited = (item.title_edited && item.title !== change.title) || (item.tags_edited && item.tags !== change.tags) || item.note !== change.note
        if (isEdited) {
          throw new Error('This item has been edited since it was saved. It was not moved to the bin.')
        }
        bin([change.itemId])
      } else {
        this.checkUndo(change, forAgent)
        changes.undo(change)
      }
      db.prepare('UPDATE agent_changes SET undone_at = ? WHERE id = ?').run(library.now(), id)
      return change
    })
    this.parts.changed(change.what, true)
    return summary(change)
  }

  forget(itemIds: readonly string[]): void {
    const gone = new Set(itemIds)
    this.rewrite((change) => withoutItems(change, gone))
  }

  forgetWords(gone: Forgotten): void {
    this.rewrite((change) => {
      if (change.what === 'saved') return change.itemId === gone.itemId ? null : change
      if (change.what === 'binned') return change
      const clean = withoutOldWords(change, gone)
      if (clean.what === 'renamed' && clean.before === clean.group.name) return null
      if (clean.what !== 'edited') return { ...change, ...clean }
      const edits = clean.edits.filter(({ before }) => Object.keys(before).length)
      return edits.length ? { ...clean, edits } : null
    })
  }

  private rewrite(step: (change: Recorded) => Recorded | null): void {
    const { db } = this.parts
    const rows = db.prepare('SELECT id, change FROM agent_changes').all() as Pick<Row, 'id' | 'change'>[]
    for (const { id, change } of rows) {
      const kept = step(JSON.parse(change))
      if (kept === null) db.prepare('DELETE FROM agent_changes WHERE id = ?').run(id)
      else if (JSON.stringify(kept) !== change) db.prepare('UPDATE agent_changes SET change = ? WHERE id = ?').run(JSON.stringify(kept), id)
    }
  }

  private record(agent: string, change: Recorded): string {
    const { db, library } = this.parts
    const id = 'id' in change ? change.id : randomUUID()
    db.prepare('INSERT INTO agent_changes (id, created_at, agent, change) VALUES (?, ?, ?, ?)').run(id, library.now(), agent, JSON.stringify(change))
    db.exec('DELETE FROM agent_changes WHERE rowid IN (SELECT rowid FROM agent_changes ORDER BY rowid DESC LIMIT -1 OFFSET 200)')
    return id
  }

  private apply(request: AgentChange): Exclude<Recorded, Saved> | null {
    const { changes, bin } = this.parts
    if ('ids' in request) {
      const { ids } = request
      if (!ids.length || ids.length > 200 || new Set(ids).size !== ids.length) throw new Error('Choose 1 to 200 items without repeats.')
      this.requireShared(ids)
    }
    if (request.do === 'bin') return { what: 'binned', itemIds: request.ids, binnedAt: bin(request.ids) }
    if (request.do === 'edit') {
      checkText(request)
      if (request.ids.length !== 1 && (request.title !== undefined || request.note !== undefined)) {
        throw new Error('Choose just one item to change its title or note.')
      }
      return changes.edit(request.ids, request, { added: request.addTags, removed: request.removeTags })
    }
    const { kind } = request
    const name = checkedName(request.name)
    const visible = this.visible(kind)
    const byId = visible.find((group) => group.id === name)
    const matches = byId ? [byId] : visible.filter((group) => group.name.toLowerCase() === name.toLowerCase())
    if (matches.length > 1) throw new Error(`More than one ${kind} has that name. Use the ${kind} id.`)
    const found = matches[0]
    const group = found ? { kind, id: found.id, name: found.name } : null
    if (!group && !(request.do === 'add' && request.mayCreate)) {
      throw new Error(`No matching ${kind} was found. To make one, use add_to_group with create set to true.`)
    }
    if (request.do === 'add') {
      if (!group && changes.groupNamed(kind, name)) throw new Error('That name cannot be used.')
      const change = changes.addResolved(kind, name, request.ids, group)
      if (change?.what === 'added' && kind === 'board') return { ...change, addedAt: this.placements(change.group.id, change.itemIds) }
      return change
    }
    if (request.do === 'remove') return changes.remove(group!, request.ids)
    const groups = this.groups(kind)
    const members = groups.itemIds(group!.id)
    this.requireShared(members)
    if (groups.nameOf(group!.id) !== group!.name) throw new Error('This group is not available.')
    const renamed = changes.rename(group!, checkedName(request.newName))
    return renamed && { ...renamed, members }
  }

  private checkUndo(change: Extract<Recorded, ChangeRecord>, forAgent: boolean): void {
    if (change.what === 'edited') {
      if (forAgent) this.requireShared(change.edits.map(({ itemId }) => itemId))
      const isStillThere = change.edits.some(({ itemId, after }) => {
        const item = this.parts.library.item(itemId)
        return item && Object.entries(after).some(([field, value]) => JSON.stringify(item[field as keyof Item]) === JSON.stringify(value))
      })
      if (!isStillThere) throw new Error(noUndo)
      return
    }
    const { kind, id, name } = change.group
    const groups = this.groups(kind)
    const current = groups.nameOf(id)
    if (current === undefined || (forAgent && !this.visible(kind).some((group) => group.id === id))) throw new Error(noUndo)
    const members = groups.itemIds(id)
    if (change.what === 'renamed') {
      if (current !== name) throw new Error(noUndo)
      if (forAgent) this.requireShared([...members, ...change.members!])
      return
    }
    if (forAgent) this.requireShared(change.itemIds)
    const inside = new Set(members)
    if (change.itemIds.some((itemId) => inside.has(itemId) !== (change.what === 'added'))) throw new Error(noUndo)
    if (change.what === 'added') {
      const isTouched = current !== name || (kind === 'style' && this.parts.styles.style(id)!.description !== '')
      if (change.isNew && isTouched && members.length === change.itemIds.length) throw new Error(noUndo)
      if (change.addedAt && JSON.stringify(this.placements(id, change.itemIds)) !== JSON.stringify(change.addedAt)) throw new Error(noUndo)
    }
  }

  private placements(id: string, ids: string[]): Placement[] {
    const wanted = new Set(ids)
    return this.parts.boards.detail(id)!.placements.filter(({ itemId }) => wanted.has(itemId))
  }

  private requireShared(ids: string[]): void {
    if (!this.parts.library.mayAllLeave(ids)) throw new Error(unavailable)
  }

  private visible(kind: Kind) {
    return kind === 'board' ? this.parts.overview.boards() : this.parts.overview.styles()
  }

  private groups(kind: Kind) {
    return kind === 'board' ? this.parts.boards : this.parts.styles
  }
}

function withoutItems(change: Recorded, gone: ReadonlySet<string>): Recorded | null {
  if (change.what === 'saved') return gone.has(change.itemId) ? null : change
  if (change.what !== 'edited') return change
  const edits = change.edits.filter(({ itemId }) => !gone.has(itemId))
  return edits.length ? { ...change, edits } : null
}

function summary(change: Recorded): string {
  if (change.what === 'saved') return `Saved ${change.title}`
  if (change.what === 'binned') return `Moved ${things(change.itemIds.length)} to the bin`
  return sentence(change)
}

function checkedName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim()
  if (!clean || name.length > 100) throw new Error('Use a name of 1 to 100 characters.')
  return clean
}

function checkText({ title, note }: Pick<SaveInput, 'title' | 'note'>): void {
  if (title && title.length > 200) throw new Error('Use at most 200 characters for the title.')
  if (note && note.length > 5000) throw new Error('Use at most 5000 characters for the note.')
}
