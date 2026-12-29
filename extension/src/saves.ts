import type { MediaOutcome } from '@shared/bridge'
import { plainMessage } from './messages'
import type { Draft, FromPanel, PanelNews, ToPanel } from './panel-messages'

export class Problem extends Error {
  constructor(message: string, readonly offersOpen: boolean) {
    super(message)
  }
}

export interface SaveActions {
  note(id: string, draft: Draft): Promise<unknown>
  undo(id: string): Promise<unknown>
  open(id: string): Promise<unknown>
  openApp(): void
  tellPage(tabId: number, frameId: number, news: PanelNews): void
}

export interface Job {
  signal: AbortSignal
  onShare(share: number): void
}

interface Save {
  token: string
  tabId: number
  frameId: number
  saving: Promise<MediaOutcome>
  thumb: string
  draft: Draft
  share: number | null
  stopping: AbortController
  isRemoved: boolean
  isClear: boolean
  port: ChromePort | null
}

const MOST_KEPT = 200
const LONGEST_NOTE = 4000

export class Saves {
  private readonly saves = new Map<string, Save>()

  constructor(private readonly actions: SaveActions) {}

  start(tabId: number, frameId: number, run: (job: Job) => Promise<MediaOutcome>, thumb: string): string {
    const token = crypto.randomUUID()
    const stopping = new AbortController()
    const onShare = (share: number) => {
      const save = this.saves.get(token)
      if (!save) return
      save.share = share
      save.port?.postMessage({ show: 'progress', share } satisfies ToPanel)
    }
    const saving = run({ signal: stopping.signal, onShare })
    saving.catch(() => {})
    this.saves.set(token, { token, tabId, frameId, saving, thumb, draft: { note: '', boardId: '' }, share: null, stopping, isRemoved: false, isClear: false, port: null })
    if (this.saves.size > MOST_KEPT) this.saves.delete(this.saves.keys().next().value!)
    return token
  }

  async ended(token: string, tabId: number): Promise<boolean> {
    return this.of(token, tabId).saving.then(() => true, () => false)
  }

  async open(token: string, tabId: number): Promise<void> {
    await this.actions.open((await this.of(token, tabId).saving).itemId)
  }

  showSight(token: string, tabId: number, isClear: boolean): void {
    const save = this.of(token, tabId)
    save.isClear = isClear
    save.port?.postMessage({ show: 'sight', isClear } satisfies ToPanel)
  }

  meet(port: ChromePort): void {
    let save: Save | null = null
    const tell = (message: ToPanel) => port.postMessage(message)
    port.onDisconnect.addListener(() => {
      if (save) this.leave(save)
    })
    port.onMessage.addListener((raw) => {
      const message = raw as FromPanel
      if (!save) {
        const wanted = message.does === 'open' ? this.saves.get(message.token) : undefined
        if (!wanted || wanted.port || wanted.tabId !== port.sender?.tab?.id) return port.disconnect()
        save = wanted
        wanted.port = port
        tell({ show: 'field', isSaved: false, message: '' })
        if (wanted.isClear) tell({ show: 'sight', isClear: true })
        if (wanted.share !== null) tell({ show: 'progress', share: wanted.share })
        if (wanted.thumb) tell({ show: 'thumb', address: wanted.thumb })
        wanted.saving.then(
          ({ message: words }) => { if (wanted.port === port && !wanted.isRemoved) tell({ show: 'field', isSaved: true, message: words }) },
          (error: unknown) => { if (wanted.port === port) tell({ show: 'problem', message: plainMessage(error), offersOpen: error instanceof Problem && error.offersOpen }) })
        return
      }
      switch (message.does) {
        case 'draft':
          save.draft = { note: message.draft.note.slice(0, LONGEST_NOTE), boardId: message.draft.boardId }
          return
        case 'undo': return void this.takeBack(save).then(() => tell({ show: 'removed' }), (error) => tell({ show: 'problem', message: plainMessage(error), offersOpen: false }))
        case 'stop': return save.stopping.abort(new Error('Stopped. Nothing was saved.'))
        case 'open-app': return this.actions.openApp()
        case 'height': return this.actions.tellPage(save.tabId, save.frameId, { token: save.token, news: 'height', height: message.height })
        case 'finish': return port.disconnect(), this.leave(save)
      }
    })
  }

  private of(token: string, tabId: number): Save {
    const save = this.saves.get(token)
    if (save?.tabId !== tabId) throw new Error('This was saved earlier. Look for it in Crumbs.')
    return save
  }

  private async takeBack(save: Save): Promise<void> {
    save.isRemoved = true
    save.draft = { note: '', boardId: '' }
    await this.actions.undo((await save.saving).itemId)
    this.actions.tellPage(save.tabId, save.frameId, { token: save.token, news: 'removed' })
  }

  private leave(save: Save): void {
    if (!save.port) return
    save.port = null
    const { draft } = save
    save.draft = { note: '', boardId: '' }
    if (!save.isRemoved && (draft.note.trim() || draft.boardId)) void save.saving.then(({ itemId }) => this.actions.note(itemId, draft)).catch(() => {})
    this.actions.tellPage(save.tabId, save.frameId, { token: save.token, news: 'closed' })
  }
}
