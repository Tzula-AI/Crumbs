import type { Point, Rect } from '@shared/capture'
import type { BoardChoice, MediaOutcome } from '@shared/bridge'
import { askBackground, plainMessage } from '../messages'
import { icon, make } from '../make'
import look from './mark.css?inline'

export interface MarkActions {
  howToSave(element: Element): Promise<'file' | 'record' | 'protected'>
  save(element: Element): Promise<MediaOutcome>
}

const SMALLEST = { width: 96, height: 72 }
const SMALLEST_SOUND = { width: 120, height: 24 }
const IDLE_MS = 4000
const TICK_MS = 1600
const LEAVE_MS = 250
const EDGE = 8
const POPOVER = { width: 292, height: 108 }

function savableUnder(root: Document | ShadowRoot, point: Point): Element | null {
  for (const element of root.elementsFromPoint(point.x, point.y)) {
    if (element.getRootNode() !== root) continue
    const inside = element.shadowRoot && savableUnder(element.shadowRoot, point)
    if (inside) return inside
    const isSound = element.localName === 'audio'
    if (!isSound && element.localName !== 'video' && element.localName !== 'img') continue
    const { width, height } = element.getBoundingClientRect()
    const least = isSound ? SMALLEST_SOUND : SMALLEST
    if (width >= least.width && height >= least.height) return element
  }
  return null
}

export class Mark {
  readonly host = make('crumbs-mark')
  private readonly button = make('button', { type: 'button', class: 'mark', 'aria-label': 'Save to Crumbs', title: 'Save to Crumbs' }, icon('crumbs', 17))
  private readonly root = this.host.attachShadow({ mode: 'closed' })
  private readonly saved = new WeakMap<Element, string>()
  private target: Element | null = null
  private popover: Popover | null = null
  private isBusy = false
  private leaving: ReturnType<typeof setTimeout> | undefined
  private nextLook = 0

  constructor(private readonly actions: MarkActions) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(look)
    this.root.adoptedStyleSheets = [sheet]
    this.root.append(this.button)
    this.button.hidden = true
    this.button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.isTrusted) void this.press()
    })
    for (const name of ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'mouseup', 'click', 'input', 'wheel']) this.host.addEventListener(name, (event) => event.stopPropagation())
  }

  watch(): void {
    let point: Point = { x: -1, y: -1 }
    addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return
      point = { x: event.clientX, y: event.clientY }
      this.nextLook ||= requestAnimationFrame(() => {
        this.nextLook = 0
        this.lookAt(point)
      })
    }, { capture: true, passive: true })
    document.documentElement.addEventListener('pointerleave', () => this.lookAt({ x: -1, y: -1 }))
    const follow = () => {
      if (this.target?.isConnected) this.place()
      else if (this.target) this.hide()
    }
    addEventListener('scroll', follow, { capture: true, passive: true })
    addEventListener('resize', follow)
    addEventListener('pointerdown', (event) => { if (this.popover && !event.composedPath().includes(this.host)) this.popover.finish() }, true)
  }

  hide(): void {
    this.target = null
    this.button.hidden = true
    if (!this.popover) this.host.remove()
  }

  setConcealed(isConcealed: boolean): void {
    this.host.style.display = isConcealed ? 'none' : ''
  }

  private lookAt(point: Point): void {
    if (this.popover || this.isBusy) return
    const isOnMark = !this.button.hidden && contains(this.button.getBoundingClientRect(), point)
    const found = isOnMark ? this.target : savableUnder(document, point)
    if (found) {
      clearTimeout(this.leaving)
      this.leaving = undefined
      if (found !== this.target) this.show(found)
    } else if (this.target) this.leaving ??= setTimeout(() => {
      this.leaving = undefined
      if (!this.popover && !this.isBusy) this.hide()
    }, LEAVE_MS)
  }

  private show(element: Element): void {
    this.target = element
    if (!this.host.isConnected) document.documentElement.append(this.host)
    this.setTick(this.saved.has(element))
    this.button.hidden = false
    this.place()
  }

  private place(): void {
    const { left, right, top, bottom, height } = this.target!.getBoundingClientRect()
    if (bottom < 0 || top > innerHeight) {
      this.button.hidden = true
      return
    }
    this.button.hidden = false
    const isLow = height < 80
    const x = Math.min(innerWidth - 30 - EDGE, Math.max(left, right - (isLow ? 26 : 40)))
    const y = Math.max(EDGE, top + (isLow ? -10 : 10))
    this.button.style.translate = `${x}px ${y}px`
    this.popover?.place(x, y)
  }

  private setTick(isSaved: boolean): void {
    this.button.toggleAttribute('data-saved', isSaved)
    const label = isSaved ? 'Saved. Open in Crumbs' : 'Save to Crumbs'
    this.button.setAttribute('aria-label', label)
    this.button.title = label
    this.button.replaceChildren(icon(isSaved ? 'tick' : 'crumbs', isSaved ? 18 : 17))
  }

  private async press(): Promise<void> {
    const { target } = this
    if (!target || this.isBusy || this.popover) return
    const known = this.saved.get(target)
    if (known) return void askBackground('open', { id: known }).catch(() => this.saved.delete(target))
    this.isBusy = true
    const thumb = thumbOf(target)
    try {
      const { state } = await askBackground<{ state: string }>('status')
      if (state !== 'ready') return this.openPopover(target, thumb).showProblem(state === 'closed' ? 'Crumbs is not open.' : 'Turn on the browser extension in Crumbs, under Settings.', state === 'closed')
      const how = await this.actions.howToSave(target)
      const saving = this.actions.save(target)
      if (how === 'file') this.openPopover(target, thumb).follow(saving)
      else {
        await saving.catch(() => {})
        this.openPopover(target, thumb).follow(saving)
      }
    } catch (error) {
      this.openPopover(target, thumb).showProblem(plainMessage(error), false)
    } finally {
      this.isBusy = false
    }
  }

  private openPopover(target: Element, thumb: HTMLCanvasElement): Popover {
    if (this.target !== target) this.show(target)
    this.popover?.close()
    const popover = new Popover(thumb, {
      saved: (id) => {
        this.saved.set(target, id)
        if (this.target === target) this.setTick(true)
      },
      removed: () => {
        this.saved.delete(target)
        if (this.target === target) this.setTick(false)
      },
      failed: (message) => this.openPopover(target, thumb).showProblem(message, false),
      closed: () => {
        if (this.popover === popover) this.popover = null
        this.leaving = setTimeout(() => {
          this.leaving = undefined
          if (!this.popover && !this.isBusy) this.hide()
        }, TICK_MS)
      }
    })
    this.popover = popover
    this.root.append(popover.element)
    this.place()
    popover.focus()
    return popover
  }
}

const contains = ({ left, top, right, bottom }: DOMRect, { x, y }: Point) => x >= left - 4 && x <= right + 4 && y >= top - 4 && y <= bottom + 4

function thumbOf(element: Element): HTMLCanvasElement {
  const canvas = make('canvas', { class: 'thumb', width: '120', height: '80' })
  const source = element as HTMLImageElement | HTMLVideoElement
  const [width, height] = element.localName === 'video' ? [(source as HTMLVideoElement).videoWidth, (source as HTMLVideoElement).videoHeight] : [(source as HTMLImageElement).naturalWidth, (source as HTMLImageElement).naturalHeight]
  if (!width || !height) return canvas
  const scale = Math.max(120 / width, 80 / height)
  const cut: Rect = { x: (width - 120 / scale) / 2, y: (height - 80 / scale) / 2, width: 120 / scale, height: 80 / scale }
  try {
    canvas.getContext('2d')!.drawImage(source, cut.x, cut.y, cut.width, cut.height, 0, 0, 120, 80)
  } catch {
    return canvas
  }
  return canvas
}

interface PopoverEvents {
  saved(id: string): void
  removed(): void
  failed(message: string): void
  closed(): void
}

class Popover {
  readonly element: HTMLFormElement
  private readonly note = make('input', { class: 'note', 'aria-label': 'Note', placeholder: 'Add a note', maxlength: '4000', autocomplete: 'off' })
  private readonly boardName = make('span', {}, 'Add to a board')
  private readonly boardCover = make('i', {}, icon('board', 18))
  private readonly boardButton = make('button', { type: 'button', class: 'board', 'aria-expanded': 'false' }, this.boardCover, this.boardName, icon('down', 14))
  private readonly undo = make('button', { type: 'button', class: 'plain' }, 'Undo')
  private readonly saveButton = make('button', { type: 'submit', class: 'primary' }, 'Save')
  private readonly message = make('p', { role: 'status' })
  private readonly list = make('div', { class: 'list', role: 'menu', 'aria-label': 'Boards' })
  private saving: Promise<MediaOutcome> | null = null
  private boardId = ''
  private isClosed = false
  private isSaved = false
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(thumb: HTMLCanvasElement, private readonly events: PopoverEvents) {
    this.message.hidden = true
    this.list.hidden = true
    this.undo.hidden = true
    this.element = make('form', { class: 'popover' },
      make('div', { class: 'row' }, thumb, this.note),
      make('div', { class: 'row' }, this.boardButton, this.undo, this.saveButton),
      this.message, this.list)
    this.element.addEventListener('submit', (event) => {
      event.preventDefault()
      this.finish()
    })
    this.element.addEventListener('keydown', (event) => {
      this.stay()
      if (event.key === 'Escape') this.finish()
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !this.note.value) void this.takeBack()
      else return
      event.preventDefault()
    })
    this.element.addEventListener('pointermove', () => this.stay())
    this.boardButton.addEventListener('click', () => void this.toggleBoards())
    this.undo.addEventListener('click', () => void this.takeBack())
  }

  place(x: number, y: number): void {
    const { width } = POPOVER
    const height = this.element.offsetHeight || POPOVER.height
    const left = Math.max(EDGE, Math.min(innerWidth - width - EDGE, x + 30 - width))
    const below = y + 38
    const top = below + height > innerHeight - EDGE ? Math.max(EDGE, y - height - 8) : below
    this.element.style.translate = `${left}px ${top}px`
  }

  focus(): void {
    this.note.focus({ preventScroll: true })
  }

  follow(saving: Promise<MediaOutcome>): void {
    this.saving = saving
    this.element.setAttribute('aria-busy', 'true')
    saving.then(({ itemId, message }) => {
      this.isSaved = true
      this.events.saved(itemId)
      this.element.removeAttribute('aria-busy')
      this.undo.hidden = false
      if (message) this.say(message)
      this.stay()
    }, (error) => {
      if (this.isClosed) this.events.failed(plainMessage(error))
      else this.showProblem(plainMessage(error), false)
    })
  }

  showProblem(message: string, offersOpen: boolean): void {
    this.saving = null
    clearTimeout(this.idle)
    const text = make('p', { role: 'alert' }, message)
    const open = make('button', { type: 'button', class: 'primary' }, 'Open Crumbs')
    open.addEventListener('click', () => {
      void askBackground('open-app')
      this.close()
    })
    this.element.classList.add('problem')
    this.element.removeAttribute('aria-busy')
    this.element.replaceChildren(text, ...(offersOpen ? [open] : []))
    if (offersOpen) open.focus({ preventScroll: true })
  }

  finish(): void {
    if (this.isClosed) return
    const { saving, boardId } = this
    const note = this.note.value.trim()
    if (saving && (note || boardId)) void saving.then(({ itemId }) => askBackground('note', { id: itemId, note, boardId })).catch(() => {})
    this.close()
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    clearTimeout(this.idle)
    this.element.remove()
    this.events.closed()
  }

  private say(message: string): void {
    this.message.textContent = message
    this.message.hidden = false
  }

  private stay(): void {
    clearTimeout(this.idle)
    if (this.isSaved && this.list.hidden) this.idle = setTimeout(() => this.finish(), IDLE_MS)
  }

  private async takeBack(): Promise<void> {
    const { saving } = this
    if (!saving) return
    try {
      await askBackground('undo', { id: (await saving).itemId })
      this.events.removed()
      this.saving = null
      this.element.classList.add('problem')
      this.element.replaceChildren(make('p', { role: 'status' }, 'Removed'))
      setTimeout(() => this.close(), TICK_MS)
    } catch (error) {
      this.showProblem(plainMessage(error), false)
    }
  }

  private async toggleBoards(): Promise<void> {
    const willOpen = this.list.hidden
    this.list.hidden = !willOpen
    this.boardButton.setAttribute('aria-expanded', String(willOpen))
    this.stay()
    if (!willOpen) return this.focus()
    try {
      const boards = await askBackground<BoardChoice[]>('boards')
      this.list.replaceChildren(...boards.map((board) => this.boardRow(board)), this.newBoardRow())
    } catch (error) {
      this.say(plainMessage(error))
    }
  }

  private boardRow(board: BoardChoice): HTMLElement {
    const isChosen = board.id === this.boardId
    const row = make('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(isChosen), class: 'board-row' },
      coverOf(board), make('span', {}, board.name), ...(isChosen ? [icon('tick', 16)] : []))
    row.addEventListener('click', () => this.choose(isChosen ? null : board))
    return row
  }

  private newBoardRow(): HTMLElement {
    const name = make('input', { class: 'board-name', 'aria-label': 'New board', placeholder: 'New board', maxlength: '100', autocomplete: 'off' })
    name.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      event.stopPropagation()
      if (name.value.trim()) askBackground<BoardChoice>('create-board', { name: name.value.trim() }).then((board) => this.choose(board), (error) => this.say(plainMessage(error)))
    })
    return make('label', { class: 'board-row' }, make('i', {}, icon('plus', 16)), name)
  }

  private choose(board: BoardChoice | null): void {
    this.boardId = board?.id ?? ''
    this.boardName.textContent = board?.name ?? 'Add to a board'
    this.boardButton.toggleAttribute('data-chosen', !!board)
    this.boardCover.replaceChildren(board ? coverOf(board) : icon('board', 18))
    this.list.hidden = true
    this.boardButton.setAttribute('aria-expanded', 'false')
    this.focus()
    this.stay()
  }
}

function coverOf({ cover }: BoardChoice): HTMLElement {
  if (!cover) return make('i', {}, icon('board', 14))
  const canvas = make('canvas', { width: '44', height: '44' })
  const bytes = Uint8Array.from(atob(cover.split(',')[1]), (letter) => letter.charCodeAt(0))
  void createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })).then((picture) => {
    const edge = Math.min(picture.width, picture.height)
    canvas.getContext('2d')!.drawImage(picture, (picture.width - edge) / 2, (picture.height - edge) / 2, edge, edge, 0, 0, 44, 44)
  }, () => {})
  return canvas
}
