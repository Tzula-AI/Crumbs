import type { BoardChoice } from '@shared/bridge'
import { icon, make } from './make'
import { askBackground, plainMessage } from './messages'
import { PANEL_PORT, type FromPanel, type ToPanel } from './panel-messages'
import { ClearSight } from './visible'

const IDLE_MS = 4000
const REMOVED_MS = 1600

class Panel {
  private readonly thumb = make('span', { class: 'thumb' })
  private readonly note = make('input', { class: 'note', 'aria-label': 'Note', placeholder: 'Add a note', maxlength: '4000', autocomplete: 'off' })
  private readonly boardName = make('span', {}, 'Add to a board')
  private readonly boardCover = make('i', {}, icon('board', 18))
  private readonly boardButton = make('button', { type: 'button', class: 'board', 'aria-expanded': 'false' }, this.boardCover, this.boardName, icon('down', 14))
  private readonly undo = make('button', { type: 'button', class: 'plain' }, 'Undo')
  private readonly controls = make('div', { class: 'row' }, this.boardButton, this.undo, make('button', { type: 'submit', class: 'primary' }, 'Save'))
  private readonly message = make('p', { role: 'status' })
  private readonly list = make('div', { class: 'list', role: 'menu', 'aria-label': 'Boards' })
  private readonly form = make('form', {}, make('div', { class: 'row' }, this.thumb, this.note), this.controls, this.message, this.list)
  private readonly sight = new ClearSight(this.controls)
  private boardId = ''
  private isSaved = false
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly port: ChromePort) {
    this.message.hidden = true
    this.list.hidden = true
    this.undo.hidden = true
    document.body.append(this.form)
    this.sight.start()
    port.onMessage.addListener((message) => this.follow(message as ToPanel))
    new ResizeObserver(() => this.tell({ does: 'height', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body)
    this.form.addEventListener('click', (event) => {
      if (event.isTrusted && (event.detail === 0 || this.sight.isSettled)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }, true)
    this.form.addEventListener('submit', (event) => {
      event.preventDefault()
      this.tell({ does: 'finish' })
    })
    document.addEventListener('keydown', (event) => {
      if (document.activeElement === document.body) this.focus()
      this.stay()
      if (event.key === 'Escape') this.tell({ does: 'finish' })
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !this.note.value && this.isSaved) this.tell({ does: 'undo' })
      else return
      event.preventDefault()
    })
    this.form.addEventListener('pointermove', () => this.stay())
    this.note.addEventListener('input', () => this.tellDraft())
    this.boardButton.addEventListener('click', () => void this.toggleBoards())
    this.undo.addEventListener('click', () => this.tell({ does: this.isSaved ? 'undo' : 'stop' }))
    this.focus()
  }

  private follow(message: ToPanel): void {
    if (message.show === 'thumb') {
      if (message.address.startsWith('data:image/jpeg;base64,')) this.thumb.style.backgroundImage = `url("${message.address}")`
      return
    }
    if (message.show === 'sight') return this.sight.saw(message.isClear)
    if (message.show === 'problem') return this.showProblem(message.message, message.offersOpen)
    if (message.show === 'progress') {
      this.undo.textContent = 'Stop'
      this.undo.hidden = false
      return this.say(`Saving the original, ${Math.floor(message.share * 100)}%`)
    }
    if (message.show === 'removed') {
      this.showWords(make('p', { role: 'status' }, 'Removed'))
      setTimeout(() => this.tell({ does: 'finish' }), REMOVED_MS)
      return
    }
    this.isSaved = message.isSaved
    this.undo.hidden = !message.isSaved
    this.undo.textContent = 'Undo'
    this.say(message.message)
    this.stay()
  }

  private showProblem(message: string, offersOpen: boolean): void {
    const open = make('button', { type: 'button', class: 'primary' }, 'Open Crumbs')
    open.addEventListener('click', () => {
      this.tell({ does: 'open-app' })
      this.tell({ does: 'finish' })
    })
    this.showWords(make('p', { role: 'alert' }, message), ...(offersOpen ? [this.watched(open)] : []))
    if (offersOpen) open.focus({ preventScroll: true })
  }

  private watched(button: HTMLElement): HTMLElement {
    this.controls.replaceChildren(button)
    return this.controls
  }

  private showWords(...children: Node[]): void {
    clearTimeout(this.idle)
    this.isSaved = false
    document.body.classList.add('problem')
    this.form.classList.add('problem')
    this.form.replaceChildren(...children)
  }

  private tell(message: FromPanel): void {
    this.port.postMessage(message)
  }

  private tellDraft(): void {
    this.tell({ does: 'draft', draft: { note: this.note.value, boardId: this.boardId } })
  }

  private focus(): void {
    this.note.focus({ preventScroll: true })
  }

  private say(message: string): void {
    this.message.textContent = message
    this.message.hidden = !message
  }

  private stay(): void {
    clearTimeout(this.idle)
    if (this.isSaved && this.list.hidden) this.idle = setTimeout(() => this.tell({ does: 'finish' }), IDLE_MS)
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
    this.tellDraft()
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

addEventListener('message', ({ data }: MessageEvent<unknown>) => {
  if (typeof data !== 'object' || data === null || !('crumbsPanel' in data) || typeof data.crumbsPanel !== 'string') return
  const port = chrome.runtime.connect({ name: PANEL_PORT })
  const greeted = (message: unknown) => {
    if (document.body.childElementCount > 1 || (message as ToPanel).show !== 'field') return
    new Panel(port)
  }
  port.onMessage.addListener(greeted)
  port.postMessage({ does: 'open', token: data.crumbsPanel } satisfies FromPanel)
})
