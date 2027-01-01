import type { DockView, NoteDraft, ReadWords, SavedLook } from '@shared/capture'
import type { Item } from '@shared/types'
import type { FrontPage } from '../desktop-context'
import type { CaptureOptions } from '.'
import type { Note } from './in-progress'
import { keepDraft, markPrivate, startNote } from './note'
import type { RecentSaves } from './recent-saves'

const MOST_EXTENSION_OFFERS = 3

interface NotesParts {
  options: Pick<CaptureOptions, 'engine' | 'memory' | 'lacksExtension' | 'untilDone'>
  saves: RecentSaves
  frontPage(): Promise<FrontPage>
  tell(channel: string, value?: unknown): void
  opened(view: DockView, saving: Promise<Item>): void
  ended(): void
  failed(error: unknown): void
}

export class Notes {
  current: Note | null = null

  constructor(private readonly parts: NotesParts) {}

  open(saves: Promise<Item>[], saved: SavedLook, message = '', canMark = false): Note {
    const { options, opened, failed } = this.parts
    const note = startNote(saves, (id, held) => { if (this.current === held) options.engine.holdAi(id) })
    this.current = note
    opened({ view: 'note', saved, message, canMark }, saves[0])
    if (saves.length === 1) void this.checkMarking(note)
    if (saved.look === 'picture' || saved.look === 'video') void this.offerExtension(note)
    let failures = 0
    for (const saving of saves) saving.catch((error: unknown) => {
      if (++failures === saves.length) {
        clearInterval(note.holding)
        if (this.current === note) this.end()
      }
      failed(error)
    })
    return note
  }

  private async checkMarking(note: Note): Promise<void> {
    const markup = await note.saves[0].then(({ id }) => this.parts.options.engine.markup(id, 0)).catch(() => null)
    if (this.current === note) this.parts.tell('dock:can-mark', markup?.problem === '')
  }

  private async offerExtension(note: Note): Promise<void> {
    const { options: { memory, lacksExtension }, frontPage, tell } = this.parts
    if (memory.current.extensionOffers >= MOST_EXTENSION_OFFERS || !(await frontPage()).pageUrl || this.current !== note || !lacksExtension()) return
    memory.change({ extensionOffers: memory.current.extensionOffers + 1 })
    tell('dock:offer-extension')
  }

  async readWords(note: Note): Promise<void> {
    const { engine } = this.parts.options
    const tell = (words: ReadWords) => { if (this.current === note) this.parts.tell('dock:words', words) }
    try {
      const [{ localSearch }, item] = await Promise.all([engine.settings(), note.saves[0]])
      if (item.type !== 'image') return
      if (localSearch !== 'on') return tell({ state: localSearch })
      tell({ state: 'reading' })
      const words = (await engine.wordsIn(item.id)).trim()
      tell(words ? { state: 'read', words } : { state: 'none' })
    } catch {
      tell({ state: 'failed' })
    }
  }

  changeDraft(draft: NoteDraft): void {
    const { current: note } = this
    if (!note) return
    const { engine, untilDone } = this.parts.options
    const hasChangedPrivacy = draft.isPrivate !== note.draft.isPrivate
    note.draft = draft
    if (!hasChangedPrivacy) return
    note.markingPrivate = note.markingPrivate.then(() => markPrivate(engine, note.saves, draft.isPrivate)).catch(() => {})
    void untilDone(note.markingPrivate)
  }

  async commit(first: Promise<unknown> = Promise.resolve()): Promise<void> {
    const { current: note } = this
    if (!note) return
    this.end()
    clearInterval(note.holding)
    const { options: { engine, untilDone }, failed } = this.parts
    await untilDone(first.then(() => keepDraft(engine, note))).catch(failed)
  }

  undo(): boolean {
    const { current: note } = this
    if (!note) return false
    const { options: { engine }, saves } = this.parts
    this.end()
    clearInterval(note.holding)
    for (const saving of note.saves) {
      saves.forget(saving)
      void this.takeBack(saving).then(() => saving).then(({ id }) => engine.releaseAi(id), () => {})
    }
    return true
  }

  async takeBack(saving: Promise<Item>): Promise<boolean> {
    const { options: { engine, untilDone }, saves, failed } = this.parts
    const item = await saving.catch(() => null)
    if (!item) return false
    try {
      await untilDone(engine.moveToBin([item.id]))
      saves.forgetItem(item.id)
      return true
    } catch (error) {
      failed(error)
      return false
    }
  }

  private end(): void {
    this.current = null
    this.parts.ended()
  }
}
