import { readFile } from 'node:fs/promises'
import { commentLine } from '@shared/marks'
import type { HexColor, Item, ItemType } from '@shared/types'
import type { ChatPart, Exchange, ToolCall } from '../ai/client'
import { parseJsonObject } from '../ai/json'
import { colorName } from '../colornames'
import type { Library } from '../library'
import type { MediaStore } from '../media'
import type { Wanted } from '../retrieval/filter'
import { callers, type Retrieval } from '../retrieval/retrieve'
import { shorten } from '../text'
import type { ChangeRecord, LibraryChanges } from './changes'
import type { Group, Overview } from './overview'
import { tools } from './prompt'
import type { ChatStore, MessageRow } from './store'
import { numbersMentioned } from './text'

export interface ConversationParts {
  library: Library
  media: MediaStore
  retrieval: Retrieval
  overview: Overview
  store: ChatStore
  changes: LibraryChanges
  doneBefore: readonly ChangeRecord[]
  remember(change: ChangeRecord): void
  checkIsCurrent(): void
}

const maxEarlierMessages = 16
const maxEarlierLength = 12_000
const maxMessageLength = 3_000
const maxSubjectItems = 30
const maxCandidates = 12
const fewCandidates = 6
const maxFoundItems = 16
const mostFoundItems = 50
const maxChangedItems = 200
const maxLookedAt = 8
const maxFollowedItems = 6
const maxFirstPictures = 12
const maxCandidatePictures = 6
const maxPicturesPerSearch = 6
const maxPictures = 28
const maxComments = 20
const maxPictureHeight = 4000
const thumbWidth = 640
const picturedTypes = new Set<ItemType>(['image', 'component', 'video', 'link', 'file'])
const leftOut = '(This answer is not available any more.)'
const noAnswer = '(No answer was given.)'
const unknownItems = 'You do not know items with these names.'

export class LibraryConversation {
  readonly exchanges: Exchange[] = []
  readonly given = new Set<string>()
  private readonly described = new Set<string>()
  private readonly pictured = new Set<string>()

  private constructor(
    private readonly chatId: string,
    private readonly parts: ConversationParts
  ) {}

  static async start(chatId: string, question: MessageRow, earlier: readonly MessageRow[], parts: ConversationParts): Promise<LibraryConversation> {
    const conversation = new LibraryConversation(chatId, parts)
    await conversation.open(question, earlier)
    return conversation
  }

  itemsMentionedIn(written: string): string[] {
    const ids = this.parts.store.itemIdsFor(this.chatId, numbersMentioned(written))
    return this.parts.library.shareable(ids.filter((id) => this.given.has(id)))
  }

  async runTools(text: string, calls: readonly ToolCall[]): Promise<void> {
    this.exchanges.push({ from: 'model', text, calls: [...calls] })
    const pictures: ChatPart[] = []
    for (const call of calls) {
      this.parts.checkIsCurrent()
      const { facts, items } = await this.run(call)
      const shown = items.map((item) => (this.described.has(item.id) ? { id: this.nameOf(item), title: item.title } : this.factsAbout(item)))
      this.exchanges.push({ from: 'tool', callId: call.id, text: JSON.stringify({ ...facts, items: shown }) })
      pictures.push(...(await this.picturesOf(items, maxPicturesPerSearch)))
    }
    if (pictures.length) this.exchanges.push({ from: 'person', content: [{ type: 'text', text: 'Pictures of the items found:' }, ...pictures] })
  }

  private async open(question: MessageRow, earlier: readonly MessageRow[]): Promise<void> {
    const { library, retrieval, overview, changes, doneBefore } = this.parts
    const earlierIds = this.addEarlier(earlier)
    const lastReply = earlier.findLast((message) => message.sender === 'crumbs' && message.item_ids.length)
    const lastIds = library.shareable(lastReply?.item_ids ?? [])
    const attached = library.visibleItems(library.shareable(question.attached_ids))
    const subject = question.about && (question.about.kind === 'board' ? overview.boards() : overview.styles()).find(({ id }) => id === question.about!.id)
    const ofSubject = subject
      ? await retrieval.retrieve({ [question.about!.kind === 'board' ? 'boardId' : 'styleId']: subject.id, limit: maxSubjectItems }, callers.chat)
      : { items: [], total: 0 }
    const followed = library.visibleItems(lastIds)

    const found = await retrieval.retrieve({ text: question.text, limit: maxCandidates }, callers.chat)
    const previous = earlier.findLast(({ sender }) => sender === 'person')
    const foundBefore = previous ? await retrieval.retrieve({ text: previous.text, limit: maxCandidates / 2 }, callers.chat) : { items: [] }
    const startingPoints = attached.length ? attached : followed
    const alike = await Promise.all(
      startingPoints.slice(0, maxFollowedItems).map((item) => retrieval.similar(item.id, startingPoints.length === 1 ? maxCandidates : 3, callers.chat))
    )
    const fitting = this.sharedOnly([...found.items, ...alike.flat(), ...foundBefore.items])
    const candidates = fitting.length < fewCandidates ? uniqueItems([...fitting, ...retrieval.newestToShare(fewCandidates)]) : fitting

    const items = uniqueItems([...attached, ...ofSubject.items, ...followed, ...candidates])
    const alreadyDone = changes.toldToAi(doneBefore)
    const data = {
      now: new Date().toString().slice(0, 21),
      library: overview.facts(),
      ...(attached.length && { attached_to_this_question: attached.map((item) => this.nameOf(item)) }),
      ...(subject && {
        this_question_is_about: { [question.about!.kind]: subject.name, holds: ofSubject.total, items: ofSubject.items.map((item) => this.nameOf(item)) }
      }),
      ...(followed.length && { items_of_your_last_answer_in_order: followed.map((item) => this.nameOf(item)) }),
      ...(alreadyDone.length && { already_done_for_this_question: alreadyDone }),
      items: items.map((item) => this.factsAbout(item)),
      earlier_items: library
        .visibleItems(library.shareable(earlierIds))
        .filter((item) => !this.described.has(item.id))
        .map((item) => ({ id: this.nameOf(item), type: item.type, title: item.title }))
    }
    const important = await this.picturesOf(uniqueItems([...attached, ...ofSubject.items, ...followed]), maxFirstPictures)
    const others = await this.picturesOf(candidates, Math.min(maxCandidatePictures, maxFirstPictures - important.length / 2))
    this.exchanges.push({
      from: 'person',
      content: [{ type: 'text', text: `Data:\n${JSON.stringify(data)}` }, ...important, ...others, { type: 'text', text: `Question:\n${question.text}` }]
    })
  }

  private addEarlier(earlier: readonly MessageRow[]): string[] {
    const { library, store, changes } = this.parts
    const kept: Exchange[] = []
    const ids: string[] = []
    let length = 0
    for (const message of earlier.slice(-maxEarlierMessages).reverse()) {
      let text = message.text.slice(0, maxMessageLength)
      const done: Exchange[] = []
      if (message.sender === 'crumbs') {
        if (message.is_outdated || !library.mayAllLeave(message.given_ids)) text = leftOut
        else {
          for (const id of message.given_ids) this.given.add(id)
          for (const call of changes.pastCalls(message.changes, (id) => `item-${store.numberFor(this.chatId, id)}`)) {
            done.push(
              { from: 'model', text: '', calls: [{ id: call.id, name: call.name, input: JSON.stringify(call.input) }] },
              { from: 'tool', callId: call.id, text: JSON.stringify({ done: call.done }) }
            )
          }
        }
        text ||= noAnswer
      }
      length += text.length
      if (length > maxEarlierLength) break
      const attached = library.shareable(message.attached_ids)
      ids.push(...attached, ...store.itemIdsFor(this.chatId, message.sender === 'crumbs' ? numbersMentioned(text) : []))
      const names = attached.map((id) => `[[item-${store.numberFor(this.chatId, id)}]]`)
      kept.unshift(
        ...done,
        message.sender === 'crumbs'
          ? { from: 'model', text, calls: [] }
          : { from: 'person', content: [{ type: 'text', text: names.length ? `${text}\n(Attached: ${names.join(' ')})` : text }] }
      )
    }
    while (kept.length && kept[0].from !== 'person') kept.shift()
    this.exchanges.push(...kept)
    return ids
  }

  private async run({ name, input }: ToolCall): Promise<{ facts: Record<string, unknown>; items: Item[] }> {
    const { library, retrieval } = this.parts
    const fields = parseJsonObject(input || '{}')
    if (!fields) return { facts: { problem: 'The input was not valid JSON.' }, items: [] }
    if (name === 'search_library') {
      const { wanted, problem } = this.searchFrom(fields)
      if (problem) return { facts: { problem }, items: [] }
      const { items, total } = await retrieval.retrieve({ ...wanted, limit: mostWanted(fields.limit) }, callers.chat)
      return { facts: { matches: total, shown: items.length }, items }
    }
    if (name === 'find_similar') {
      const [id] = this.knownIds([fields.item])
      return id
        ? { facts: {}, items: this.sharedOnly(await retrieval.similar(id, maxFoundItems, callers.chat)) }
        : { facts: { problem: 'You do not know an item with this name.' }, items: [] }
    }
    if (name === 'look_at') {
      const ids = this.knownIds(Array.isArray(fields.items) ? fields.items : []).slice(0, maxLookedAt)
      return { facts: ids.length ? {} : { problem: unknownItems }, items: library.visibleItems(ids) }
    }
    const outcome = this.change(name, fields)
    if (outcome) return { facts: outcome, items: [] }
    return { facts: { problem: `There is no tool called ${shorten(name, 40)}. Use ${tools.map((tool) => tool.name).join(', ')}.` }, items: [] }
  }

  private change(tool: string, fields: Record<string, unknown>): Record<string, unknown> | null {
    const { changes } = this.parts
    const text = (field: string) => (typeof fields[field] === 'string' ? fields[field].trim() : '')
    const list = (field: string) => (Array.isArray(fields[field]) ? fields[field].map(String) : [])
    const ids = this.knownIds(list('items')).slice(0, maxChangedItems)
    if (list('items').length && !ids.length) return { problem: unknownItems }
    if (tool === 'edit_items') {
      const [title, note] = [text('title') || undefined, typeof fields.note === 'string' ? text('note') : undefined]
      if ((title ?? note) !== undefined && ids.length > 1) return { problem: 'Give a title or note to one item at a time.' }
      return this.outcome(changes.edit(ids, { title, note }, { added: list('add_tags'), removed: list('remove_tags') }))
    }
    if (tool !== 'add_to_group' && tool !== 'remove_from_group' && tool !== 'rename_group') return null
    const [kind, name, newName] = [text('kind'), text('name'), text('new_name')]
    if (kind !== 'board' && kind !== 'style') return { problem: 'kind must be board or style.' }
    if (!name) return { problem: `Give the name of the ${kind}.` }
    if (tool === 'add_to_group') return this.outcome(changes.add(kind, name, ids))
    const group = changes.groupNamed(kind, name)
    if (!group) return { problem: `There is no ${kind} with this name.` }
    if (tool === 'remove_from_group') return this.outcome(changes.remove(group, ids))
    return newName ? this.outcome(changes.rename(group, newName)) : { problem: 'Give the new name.' }
  }

  private outcome(change: ChangeRecord | null): Record<string, unknown> {
    if (!change) return { done: 'Nothing had to change. It was already like this.' }
    this.parts.remember(change)
    return { done: this.parts.changes.toldToAi([change])[0] }
  }

  private searchFrom(fields: Record<string, unknown>): { wanted: Wanted; problem: string } {
    const text = (field: string) => (typeof fields[field] === 'string' ? fields[field].trim() : '')
    const wanted: Wanted = { text: text('words') }
    const problem = (message: string) => ({ wanted, problem: message })
    const { overview } = this.parts
    if (text('type')) wanted.type = text('type') as ItemType
    if (text('colour')) {
      if (!/^#[0-9a-f]{6}$/i.test(text('colour'))) return problem('Give the colour as hex, for example #c65d3b.')
      wanted.nearColor = text('colour') as HexColor
    }
    if (text('style')) {
      wanted.styleId = groupNamed(overview.styles(), text('style'))
      if (!wanted.styleId) return problem('There is no style with this name.')
    }
    if (text('board')) {
      wanted.boardId = groupNamed(overview.boards(), text('board'))
      if (!wanted.boardId) return problem('There is no board with this name.')
    }
    for (const [field, side] of [['saved_after', 'savedAfter'], ['saved_before', 'savedBefore']] as const) {
      if (!text(field)) continue
      const time = Date.parse(`${text(field)}T00:00:00`)
      if (Number.isNaN(time)) return problem('Give dates as YYYY-MM-DD.')
      wanted[side] = time
    }
    return problem('')
  }

  private knownIds(names: readonly unknown[]): string[] {
    const { store, library } = this.parts
    const ids = store.itemIdsFor(this.chatId, names.flatMap((name) => numbersMentioned(String(name))))
    return library.shareable(ids.filter((id) => this.given.has(id)))
  }

  private sharedOnly(items: readonly Item[]): Item[] {
    const allowed = new Set(this.parts.library.shareable(items.map(({ id }) => id)))
    return uniqueItems(items.filter(({ id }) => allowed.has(id)))
  }

  private nameOf(item: Item): string {
    this.given.add(item.id)
    return `item-${this.parts.store.numberFor(this.chatId, item.id)}`
  }

  private factsAbout(item: Item): Record<string, unknown> {
    this.described.add(item.id)
    const boards = this.parts.overview.boards().flatMap(({ id, name }) => (item.boardIds.includes(id) ? [name] : []))
    return {
      id: this.nameOf(item),
      type: item.type,
      title: item.title,
      artist: item.artist || undefined,
      summary: item.aiSummary || undefined,
      tags: item.tags.length ? item.tags : undefined,
      colours: item.colorsByDominance.length ? item.colorsByDominance.slice(0, 4).map((hex) => `${hex} ${colorName(hex)}`) : undefined,
      note: item.note ? shorten(item.note, 500) : undefined,
      comments_on_the_picture: item.comments.length ? item.comments.slice(0, maxComments).map((comment) => shorten(commentLine(comment, item.pages.length > 0), 240)) : undefined,
      text: item.type !== 'file' && item.readableText ? shorten(item.readableText, 300) : undefined,
      sounds_like: item.soundWords.length ? item.soundWords : undefined,
      fonts: item.component?.fonts.map(({ family, weight, sizePx }) => `${family} ${weight} ${sizePx}px`).slice(0, 4),
      seconds: item.durationMs ? Math.round(item.durationMs / 1000) : undefined,
      from: item.source || undefined,
      on_boards: boards.length ? boards : undefined,
      saved: new Date(item.createdAt).toString().slice(0, 15)
    }
  }

  private async picturesOf(items: readonly Item[], limit: number): Promise<ChatPart[]> {
    const { library, media } = this.parts
    const parts: ChatPart[] = []
    for (const item of items) {
      if (parts.length / 2 >= limit || this.pictured.size >= maxPictures) break
      const row = library.row(item.id)
      const picture = row && library.pictureOf(row, 0)
      const height = item.height * Math.min(1, thumbWidth / item.width)
      if (!picture || !picturedTypes.has(item.type) || height > maxPictureHeight || this.pictured.has(item.id)) continue
      const { path, mime } = media.thumbFile(item.id, picture)
      const bytes = await readFile(path).catch(() => null)
      if (!bytes) continue
      this.pictured.add(item.id)
      parts.push(
        { type: 'text', text: `${this.nameOf(item)}:` },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${bytes.toString('base64')}` } }
      )
    }
    return parts
  }
}

function mostWanted(limit: unknown): number {
  return typeof limit === 'number' && limit >= 1 ? Math.min(Math.floor(limit), mostFoundItems) : maxFoundItems
}

function uniqueItems(items: readonly Item[]): Item[] {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

function groupNamed(groups: readonly Pick<Group, 'id' | 'name'>[], wanted: string): string | undefined {
  const name = wanted.toLowerCase()
  const exact = groups.find((group) => group.name.toLowerCase() === name)
  return (exact ?? groups.find((group) => group.name.toLowerCase().includes(name)))?.id
}
