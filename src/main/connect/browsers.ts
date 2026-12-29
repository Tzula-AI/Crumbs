import { randomUUID } from 'node:crypto'
import type { BoardChoice, BrowserPage, Described, Handlers, Hello, Line, MediaOutcome, PageFacts, PageSave, WebPart } from '@shared/bridge'
import type { Part, PickMode, PlayingSong, Point, Rect } from '@shared/capture'
import type { Board, Item, SaveInput } from '@shared/types'
import type { BrowserLink, PageMedia } from '../capture/browser-link'
import type { PartSource } from '../capture/parts'
import type { SeenWindow } from '../capture/window-source'
import type { FrontPage } from '../desktop-context'
import { pageInWindow, pageWithoutWindows, type OpenPage } from './pages'
import type { Guest } from './guest-line'
import { SharedLibrary, type LibraryReader } from './shared-library'
import { Uploads } from './uploads'

export interface PageRecording {
  finish(): void
  saving: Promise<Item>
}

export interface BrowserActions {
  save(input: SaveInput): Promise<Item>
  addNote(id: string, note: string): Promise<void>
  addToBoard(id: string, boardId: string): Promise<void>
  createBoard(name: string): Promise<Board>
  moveToBin(id: string): Promise<void>
  coverOf(id: string): string
  record(wanted: { region: Rect | null; limitMs: number; page: FrontPage }): Promise<PageRecording>
  openItem(id: string): void
  chooseArea(): void
  asSaveInput(bytes: Uint8Array, mime: string, name: string): Promise<SaveInput>
  item(id: string): Promise<Item | null>
  library: LibraryReader
}

interface Browser {
  name: string
  canReadPages: boolean
  line: Line
  uploads: Uploads
}

const LOOK_DEADLINE_MS = 400
const PARTS_DEADLINE_MS = 250
const PLAN_DEADLINE_MS = 1500
const MEDIA_PLAN_DEADLINE_MS = 5000
const DESCRIBE_DEADLINE_MS = 5000
const PICTURE_DEADLINE_MS = 20_000
const SCROLL_DEADLINE_MS = 60_000
const MOST_BOARDS = 60
const COVERS_LOOKED_AT = 20
const LONGEST_RECORDING_MS = 60_000
const SCROLLING = 'scroll'

const words = (value: unknown, longest: number) => (typeof value === 'string' ? value.slice(0, longest) : '')
const facts = ({ url, title, siteName }: PageFacts): FrontPage => ({ pageUrl: words(url, 8000), pageTitle: words(title, 500), source: words(siteName, 80) })

export class Browsers implements BrowserLink {
  readonly parts: PartSource
  private readonly library: SharedLibrary
  private readonly browsers = new Set<Browser>()
  private looking: Promise<OpenPage[]> = Promise.resolve([])
  private givenParts = new Map<string, { page: OpenPage; webId: string }>()
  private windowAt: (point: Point) => Promise<SeenWindow | null | undefined> = async () => undefined

  constructor(private readonly actions: BrowserActions, private readonly incoming: string, private readonly changed: () => void) {
    this.library = new SharedLibrary(actions.library)
    this.parts = {
      begin: () => this.begin(),
      partsAt: (point) => this.partsAt(point),
      scrollingPageAt: (point) => this.scrollingPageAt(point),
      saveInputFor: (part, bytes, mode) => this.saveInputFor(part, bytes, mode),
      saveDeadlineMs: (part) => (part.id.startsWith(SCROLLING) ? SCROLL_DEADLINE_MS : part.kind === 'picture' ? PICTURE_DEADLINE_MS : DESCRIBE_DEADLINE_MS),
      end: () => this.givenParts.clear()
    }
  }

  get connected(): { browser: string; canReadPages: boolean }[] {
    return [...this.browsers].map(({ name, canReadPages }) => ({ browser: name, canReadPages }))
  }

  useWindows(windowAt: (point: Point) => Promise<SeenWindow | null | undefined>): void {
    this.windowAt = windowAt
  }

  welcome(hello: Extract<Hello, { role: 'extension' }>): Guest {
    const uploads = new Uploads(this.incoming)
    let browser: Browser | undefined
    return {
      greeting: null,
      handlers: this.handlersFor(uploads, (canReadPages) => {
        if (browser) browser.canReadPages = canReadPages
        this.changed()
      }),
      joined: (line) => {
        browser = { name: String(hello.browser).slice(0, 40) || 'Browser', canReadPages: hello.canReadPages === true, line, uploads }
        this.browsers.add(browser)
        this.changed()
      },
      left: () => {
        if (browser) this.browsers.delete(browser)
        void uploads.dropAll()
        this.changed()
      }
    }
  }

  async pageAt(point: Point): Promise<FrontPage | null> {
    const page = await this.openPageAt(point, this.looking)
    return page && /^https?:/i.test(page.url) ? facts(page) : null
  }

  lookAtPages(): void {
    this.looking = this.openPages()
  }

  async song(): Promise<PlayingSong | null> {
    const songs = await Promise.all([...this.browsers].map(({ line }) => line.ask<PlayingSong | null>('song', undefined, PLAN_DEADLINE_MS).catch(() => null)))
    const song = songs.find((found) => found && words(found.title, 1))
    if (!song) return null
    const artworkUrl = words(song.artworkUrl, 8000)
    return { title: words(song.title, 300), artist: words(song.artist, 300), url: words(song.url, 8000), artworkUrl: /^https?:/i.test(artworkUrl) ? artworkUrl : '' }
  }

  async mediaOf(part: Part): Promise<PageMedia | null> {
    const given = this.givenParts.get(part.id)
    if (!given || (part.kind !== 'video' && part.kind !== 'sound')) return null
    const { page, webId } = given
    const target = { tabId: page.tabId, id: webId }
    const plan = await page.line.ask<PageMedia['how'] | null>('media-plan', target, MEDIA_PLAN_DEADLINE_MS).catch(() => null)
    if (!plan) return null
    return {
      how: plan,
      save: () => this.savedBy(page.line, 'save-media', target)
    }
  }

  async playingSound(): Promise<PageMedia | null> {
    const found = await Promise.all([...this.browsers].map(async ({ line }) => ({ line, sound: await line.ask<unknown>('playing-sound', undefined, PLAN_DEADLINE_MS).catch(() => null) })))
    const [only, ...others] = found.filter(({ sound }) => sound)
    return only && !others.length ? { how: 'file', save: () => this.savedBy(only.line, 'save-sound', only.sound) } : null
  }

  private async savedBy(line: Line, ask: string, target: unknown): Promise<{ item: Item; message: string }> {
    const { itemId, message } = await line.ask<MediaOutcome>(ask, target, 0)
    const item = await this.actions.item(itemId)
    if (!item) throw new Error('This could not be saved.')
    return { item, message }
  }

  private async begin(): Promise<void> {
    this.givenParts.clear()
    if (!this.browsers.size) {
      this.looking = Promise.resolve([])
      throw new Error('No browser is connected.')
    }
    this.lookAtPages()
    await this.looking
  }

  private async openPages(): Promise<OpenPage[]> {
    const found = await Promise.all([...this.browsers].map(async ({ line }) => {
      const pages = await line.ask<BrowserPage[]>('pages', undefined, LOOK_DEADLINE_MS).catch(() => [])
      return pages.map((page) => ({ ...page, line }))
    }))
    return found.flat()
  }

  private async openPageAt(point: Point, looking: Promise<OpenPage[]>): Promise<OpenPage | null> {
    const pages = await looking
    if (!pages.length) return null
    const window = await this.windowAt(point)
    if (window === undefined) return pageWithoutWindows(point, pages)
    const page = window && pageInWindow(window, pages)
    return page && { ...page, frame: window.bounds }
  }

  private async readablePageAt(point: Point): Promise<OpenPage | null> {
    const page = await this.openPageAt(point, this.looking)
    return page?.canRead ? page : null
  }

  private async partsAt(point: Point): Promise<Part[] | null> {
    const page = await this.readablePageAt(point)
    if (!page) return null
    const found = await page.line.ask<WebPart[] | null>('parts', { tabId: page.tabId, point, frame: page.frame }, PARTS_DEADLINE_MS)
    return found && found.map((part) => this.give(part, page, 'web'))
  }

  private async scrollingPageAt(point: Point): Promise<Part | null> {
    const page = await this.readablePageAt(point)
    const found = page && await page.line.ask<WebPart | null>('scrolling', { tabId: page.tabId, point, frame: page.frame }, PLAN_DEADLINE_MS)
    return found && this.give(found, page, SCROLLING)
  }

  private give(part: WebPart, page: OpenPage, prefix: string): Part {
    const id = `${prefix}:${page.tabId}:${part.id}`
    this.givenParts.set(id, { page, webId: part.id })
    return { ...part, id }
  }

  private async saveInputFor(part: Part, pictureBytes: Uint8Array, mode?: PickMode): Promise<Partial<SaveInput> | null> {
    const given = this.givenParts.get(part.id)
    if (!given) return null
    const { page: { line, tabId }, webId } = given
    const isScrolling = part.id.startsWith(SCROLLING)
    const deadline = this.parts.saveDeadlineMs!(part)
    const found = await line.ask<Described>(isScrolling ? 'stitch' : 'describe', { tabId, id: webId, wantsText: mode === 'text' }, deadline)
    const page = facts(found.page)
    switch (found.as) {
      case 'component': return { ...page, kind: 'component', bytes: pictureBytes, component: found.component }
      case 'text': return { ...page, kind: 'text', text: found.text }
      case 'picture': {
        const uploads = [...this.browsers].find((browser) => browser.line === line)?.uploads
        const input = uploads && await this.readUpload(uploads, found.picture).catch(() => null)
        return input?.kind === 'image' ? { ...page, ...input, pageTitle: page.pageTitle } : page
      }
      case 'page': return page
    }
  }

  private async readUpload(uploads: Uploads, { file, mime, name }: { file: string; mime: string; name: string }): Promise<SaveInput> {
    return this.actions.asSaveInput(await uploads.take(file), String(mime), String(name))
  }

  private handlersFor(uploads: Uploads, onAccess: (canReadPages: boolean) => void): Handlers {
    const { actions } = this
    const saved = new Set<string>()
    const recordings = new Map<string, PageRecording>()
    const own = (id: string) => {
      if (!saved.has(id)) throw new Error('This item was not saved here.')
      return id
    }
    const keep = (item: Item) => {
      saved.add(item.id)
      return item.id
    }
    return {
      access: ({ canReadPages }: { canReadPages: boolean }) => onAccess(canReadPages === true),
      'file-start': () => uploads.start(),
      'file-add': (piece: { file: string; data: string }) => uploads.add(piece),
      'file-drop': ({ file }: { file: string }) => uploads.drop(file),
      boards: async (): Promise<BoardChoice[]> =>
        Promise.all((await this.library.boards()).slice(0, MOST_BOARDS).map(async ({ id, name }) => {
          const withPicture = (await this.library.find({ boardId: id }, COVERS_LOOKED_AT)).find(({ image }) => image)
          return { id, name, cover: withPicture ? actions.coverOf(withPicture.id) : '' }
        })),
      'create-board': async ({ name }: { name: string }): Promise<BoardChoice> => {
        const board = await actions.createBoard(name)
        return { id: board.id, name: board.name, cover: '' }
      },
      save: async (wanted: PageSave) => {
        const page = { ...facts(wanted.page), ...(wanted.title ? { pageTitle: words(wanted.title, 500) } : {}) }
        if (wanted.as === 'file') return keep(await actions.save({ ...(await this.readUpload(uploads, wanted)), ...page }))
        const poster = wanted.picture && await this.readUpload(uploads, wanted.picture).catch(() => null)
        return keep(await actions.save(poster?.kind === 'image' ? { ...poster, ...page } : { kind: 'url', url: wanted.page.url, ...page }))
      },
      note: async ({ id, note, boardId }: { id: string; note: string; boardId: string }) => {
        if (note.trim()) await actions.addNote(own(id), note.trim().slice(0, 4000))
        if (boardId) await actions.addToBoard(own(id), boardId)
      },
      undo: ({ id }: { id: string }) => actions.moveToBin(own(id)),
      open: ({ id }: { id: string }) => actions.openItem(own(id)),
      'choose-area': () => actions.chooseArea(),
      'record-start': async ({ region, limitMs, page }: { region: Rect | null; limitMs: number; page: PageFacts }) => {
        const recording = await actions.record({ region, limitMs: Math.min(LONGEST_RECORDING_MS, Math.max(500, limitMs)), page: facts(page) })
        const id = randomUUID()
        recordings.set(id, recording)
        recording.saving.catch(() => {})
        return id
      },
      'record-saved': async ({ recording }: { recording: string }) => {
        await recordings.get(recording)?.saving
      },
      'record-finish': async ({ recording: id }: { recording: string }) => {
        const recording = recordings.get(id)
        if (!recording) throw new Error('This recording has ended.')
        recordings.delete(id)
        recording.finish()
        return keep(await recording.saving)
      }
    }
  }
}
