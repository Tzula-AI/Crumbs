import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { screen, type Display, type Session } from 'electron'
import type {
  DockView, GlassArea, NoteDraft, OverlayChoice, OverlayExtras, OverlayOpening, Part, PickMode, PlayingSong, Point, RawPicture, Recorded, ReadWords, RecordingPlan, Rect, SavedLook
} from '@shared/capture'
import type { Item, SaveInput } from '@shared/types'
import type { Engine } from '../engine/contract'
import { pageOfWindow, readFrontPage, readPlayingSong, type FrontPage } from '../desktop-context'
import { centerOf, contains, encloses, intersection, keepInside, moved, placeOutside, rectAround, roundPoint, toPixels } from '../geometry'
import { askForScreenPermission, mayCaptureScreen, screenSource, shootDisplay } from '../screenshot'
import type { BrowserLink, PageMedia } from './browser-link'
import type { Copied } from '../copied'
import { DetectedParts } from './detected-source'
import type { ForPage, Note, PageSave, Recording } from './in-progress'
import { MacGlass } from './mac-glass'
import { lookTwice } from './look-again'
import { lookOf } from './looks'
import type { CaptureMemory } from './memory'
import { keepDraft, markPrivate, startNote } from './note'
import { Parts } from './parts'
import { findVanished } from './vanished'
import { crop, encode, thumbOf, unavailable, type ScreenPicture } from './picture'
import { RecentSaves } from './recent-saves'
import { Surface, type SurfaceName } from './surfaces'
import { WindowParts } from './window-source'
import { closeDesktop, isX11Session, nudgePointer } from './x11/desktop'

const BUTTON = 72
const DOCK = { width: 520, height: 460 }
const PILL_ABOVE_BOTTOM = 48
const RECORDER = { width: 280, height: 72 }
const OUTLINE_GAP = 5
const TWO_FRAMES_MS = 40
const FLIGHT_MS = 520
const RECORDING_LIMIT_MS = 60_000
const FRONT_PAGE_DEADLINE_MS = 1500
const FOCUS_SETTLE_MS = 150
const MENU_CLOSED_MS = 260
const STILL_CLOSED_MS = 110
const LOOK_FOR_VIDEO_MS = 350
const MOST_EXTENSION_OFFERS = 3
const READ_MEDIA_DEADLINE_MS = 30_000
const DRAG_ANSWER_MS = 40
const NO_PAGE: FrontPage = { pageUrl: '', pageTitle: '', source: '' }
const NOT_SAVED = 'This could not be saved.'

type Problem = Extract<DockView, { view: 'problem' }>
type Stage = 'resting' | 'opening' | 'choosing' | 'taking' | 'noting' | 'recording'

export interface CaptureOptions {
  engine: Pick<Engine, 'save' | 'saveHeld' | 'holdAi' | 'releaseAi' | 'addPages' | 'update' | 'addToBoard' | 'moveToBin' | 'settings' | 'wordsIn'>
  memory: CaptureMemory
  surfacePages: Session
  dockPages: Session
  browsers: BrowserLink
  lacksExtension(): boolean
  untilDone<T>(work: Promise<T>): Promise<T>
  readCopied(): Promise<Copied>
  openItem(id: string): void
  openSettings(): void
}

export class Capture {
  private readonly button: Surface
  private readonly overlay: Surface
  private readonly dock: Surface
  private readonly parts: Parts
  private readonly windowParts: WindowParts
  private readonly detectedParts: DetectedParts
  private stage: Stage = 'resting'
  private display: Display = screen.getPrimaryDisplay()
  private openingPicture = unavailable<ScreenPicture>()
  private frontPage: Promise<FrontPage> = Promise.resolve(NO_PAGE)
  private song: Promise<PlayingSong | null> = Promise.resolve(null)
  private sound: Promise<PageMedia | null> = Promise.resolve(null)
  private isFrozen = false
  private isFreezeAskedFor = false
  private note: Note | null = null
  private pages: PageSave | null = null
  private recording: Recording | null = null
  private readonly saves = new RecentSaves()
  private waitingProblems: Problem[] = []
  private shownItem: Promise<Item> | null = null
  private showsButton = false
  private mediaBeingSaved = 0
  private isQuitting = false
  private isReadingCopied = false
  private readonly glass = new MacGlass()
  private outlines: Rect[] = []

  constructor(private readonly options: CaptureOptions) {
    const surface = (name: SurfaceName, width: number, height: number) => new Surface(name, {
      width, height, focusable: name !== 'button', closesAtRest: name === 'dock', pages: name === 'dock' ? options.dockPages : options.surfacePages,
      mayClose: () => this.isQuitting,
      onCloseRequest: () => this.closeFromOutside(name),
      onCrash: () => this.recoverFrom(name)
    })
    this.button = surface('button', BUTTON, BUTTON)
    this.overlay = surface('overlay', this.display.bounds.width, this.display.bounds.height)
    this.dock = surface('dock', DOCK.width, DOCK.height)
    this.glass.keepInBackground(this.button.window)
    if (this.glass.isAvailable) this.button.markAs('glass')
    this.overlay.window.on('blur', () => void this.leaveWhenFocusMoved())

    this.windowParts = new WindowParts({
      ownWindowIds: () => new Set([this.button, this.overlay, this.dock].flatMap(({ nativeId }) => nativeId ?? [])),
      toScreenPoints: (pixels) => {
        const corner = screen.screenToDipPoint({ x: pixels.x, y: pixels.y })
        const { scaleFactor } = screen.getDisplayNearestPoint(corner)
        return { ...corner, width: pixels.width / scaleFactor, height: pixels.height / scaleFactor }
      }
    })
    this.detectedParts = new DetectedParts(() => this.openingPicture)
    this.parts = new Parts([options.browsers.parts, this.detectedParts, this.windowParts])
    options.browsers.useWindows((point) => this.windowParts.windowInFrontAt(point))

    options.dockPages.setDisplayMediaRequestHandler((request, answer) => {
      if (!this.recording || request.frame !== this.dock.window.webContents.mainFrame) return answer({})
      screenSource(this.display).then((video) => answer({ video, audio: 'loopback' }), () => answer({}))
    })
    this.placeButton(options.memory.current.buttonCenter ?? this.defaultButtonCenter())
    screen.on('display-removed', () => this.placeButton(this.buttonCenter()))
    screen.on('display-metrics-changed', () => this.placeButton(this.buttonCenter()))
  }

  isRecorder(contents: Electron.WebContents): boolean {
    return this.recording !== null && this.dock.owns(contents)
  }

  setGlass(contents: Electron.WebContents, areas: readonly GlassArea[]): void {
    if (this.button.owns(contents)) this.glass.put(this.button.window, areas)
  }

  ownsDock(contents: Electron.WebContents): boolean {
    return this.dock.owns(contents)
  }

  setButtonVisible(isVisible: boolean): void {
    this.showsButton = isVisible
    if (this.stage === 'resting') this.revealButton()
  }

  async open(mode: PickMode = 'part'): Promise<void> {
    if (this.stage === 'recording') return this.dock.send('dock:stop-recording')
    if (this.stage === 'choosing') return this.leaveOverlay()
    if (this.stage === 'opening' || this.stage === 'taking') return
    this.commitNote()
    this.stage = 'opening'
    try {
      if (!mayCaptureScreen()) await askForScreenPermission()
      if (!mayCaptureScreen()) {
        this.stage = 'resting'
        return this.showProblem({ view: 'problem', problem: 'permission' })
      }
      await this.openOverlay(mode)
    } catch {
      this.stage = 'resting'
      this.closeOverlay()
      this.showProblem({ view: 'problem', problem: 'failed', message: 'Your screen could not be read.' })
    }
  }

  private async openOverlay(mode: PickMode): Promise<void> {
    const pointer = screen.getCursorScreenPoint()
    this.display = screen.getDisplayNearestPoint(pointer)
    const { bounds } = this.display
    const isButtonHere = this.showsButton && contains(bounds, this.buttonCenter())
    const mustClear = isButtonHere || this.dock.isVisible
    this.frontPage = readFrontPage().catch(() => NO_PAGE)
    this.dock.hideNow()
    if (isButtonHere) this.button.makeInvisible()
    if (mustClear) await sleep(TWO_FRAMES_MS)

    this.setFrozen(false, false)
    this.openingPicture = shootDisplay(this.display)
    await this.openingPicture
    this.outlines = []
    this.parts.begin(() => this.overlay.send('overlay:parts-ready', false))

    const { memory } = this.options
    const { lastArea, hidesLetters } = memory.current
    const fitsHere = lastArea?.displayId === this.display.id && encloses({ x: 0, y: 0, ...this.display.size }, lastArea.area)
    const opening: OverlayOpening = {
      mode,
      size: { width: bounds.width, height: bounds.height },
      pointer: this.onDisplay(pointer),
      barCenter: this.pillCenterOnDisplay(),
      buttonCenter: isButtonHere ? this.onDisplay(this.buttonCenter()) : null,
      showsLetters: !hidesLetters,
      lastArea: fitsHere ? lastArea.area : null,
      pageThumbs: this.pages?.thumbs ?? []
    }
    this.overlay.window.setIgnoreMouseEvents(false)
    this.overlay.send('overlay:open', opening)
    this.overlay.show(bounds, true)
    this.stage = 'choosing'
    this.dock.prepare()
    this.findExtras(pointer)
    void this.keepWhatVanished(opening).catch(() => {})
    void this.findVideos().catch(() => {})
  }

  private async findVideos(): Promise<void> {
    const looks = await lookTwice({ display: this.display, afterMs: LOOK_FOR_VIDEO_MS, gapMs: LOOK_FOR_VIDEO_MS, isWanted: this.untilItChanges() })
    if (!looks) return
    this.detectedParts.compareWith(...looks, this.outlines)
    this.overlay.send('overlay:parts-ready', true)
  }

  private untilItChanges(): () => boolean {
    const { openingPicture } = this
    return () => this.stage === 'choosing' && this.openingPicture === openingPicture && !this.isFrozen
  }

  private async keepWhatVanished({ barCenter, buttonCenter, pageThumbs, size }: OverlayOpening): Promise<void> {
    if (!isX11Session()) return
    const { openingPicture, display } = this
    const isWanted = this.untilItChanges()
    const before = await openingPicture
    const looks = await lookTwice({ display, afterMs: MENU_CLOSED_MS, gapMs: STILL_CLOSED_MS, isWanted })
    if (!looks) return
    const bar = { x: 0, y: barCenter.y - (pageThumbs.length ? 90 : 36), width: size.width, height: pageThumbs.length ? 126 : 72 }
    const covered = [bar, ...(buttonCenter ? [rectAround(buttonCenter, BUTTON, BUTTON)] : [])]
    if (isWanted() && findVanished(before, ...looks, covered.map((area) => toPixels(area, before.scale, before)))) this.overlay.send('overlay:freeze')
  }

  private findExtras(pointer: Point): void {
    const { openingPicture } = this
    const extras: OverlayExtras = { song: null, offersScrollingPage: false }
    const tell = (found: Partial<OverlayExtras>) => {
      Object.assign(extras, found)
      if (this.openingPicture === openingPicture && this.stage === 'choosing') this.overlay.send('overlay:extras', extras)
    }
    const playing = readPlayingSong().catch(() => null)
    this.song = this.options.browsers.song().catch(() => null).then((song) => song ?? playing)
    void this.song.then((song) => song && tell({ song }))
    this.sound = this.options.browsers.playingSound().catch(() => null)
    void this.parts.scrollingPageAt(pointer).then((page) => page && tell({ offersScrollingPage: true }))
  }

  async partsAt(point: Point, mode: PickMode): Promise<Part[]> {
    if (this.stage !== 'choosing') return []
    const { x, y } = this.display.bounds
    const found = await this.partsOnScreenAt({ x: point.x + x, y: point.y + y }, mode)
    return found.map((part) => ({ ...part, bounds: moved(part.bounds, -x, -y) }))
  }

  private async partsOnScreenAt(point: Point, mode: PickMode): Promise<Part[]> {
    if (mode === 'scrolling') {
      const page = await this.parts.scrollingPageAt(point)
      return page ? [page] : []
    }
    const chain = await this.parts.smallestToLargestAt(point)
    if (mode === 'window') return chain.filter((part) => part.kind === 'window')
    const words = mode === 'text' && chain.find((part) => part.kind === 'text')
    if (words) return [words]
    return chain
  }

  outlined(area: Rect): void {
    if (this.stage === 'choosing') this.outlines.push(area)
  }

  async picture(): Promise<RawPicture> {
    const { width, height, bgra } = await this.openingPicture
    return { width, height, bgra }
  }

  setFrozen(isFrozen: boolean, isAskedFor: boolean): void {
    this.isFrozen = isFrozen
    this.isFreezeAskedFor = isFrozen && isAskedFor
  }

  setLettersShown(isShown: boolean): void {
    this.options.memory.change({ hidesLetters: !isShown })
  }

  async choose(choice: OverlayChoice, addsPage: boolean): Promise<void> {
    if (this.stage !== 'choosing') return
    const { x, y, width, height } = this.display.bounds
    switch (choice.what) {
      case 'part': {
        const part = { ...choice.part, bounds: moved(choice.part.bounds, x, y) }
        const isMedia = (part.kind === 'video' || part.kind === 'sound') && choice.mode === 'part' && !this.isFreezeAskedFor && !addsPage
        if (isMedia && await this.takeMedia(part)) return
        if (isMedia && part.kind === 'video') {
          this.stage = 'choosing'
          return this.record(choice.part.bounds)
        }
        return this.take(part.bounds, addsPage, part, choice.mode)
      }
      case 'area':
        this.options.memory.change({ lastArea: { displayId: this.display.id, area: choice.area } })
        return this.take(moved(choice.area, x, y), addsPage, undefined, choice.mode)
      case 'screen':
        return this.take({ x, y, width, height }, addsPage)
      case 'song': {
        const song = await this.song
        return song ? this.saveWithoutPicture({ kind: 'music', ...song }) : undefined
      }
      case 'colours':
        return this.saveWithoutPicture({ kind: 'colour', colors: choice.colors })
    }
  }

  repeatLastArea(): void {
    const { lastArea } = this.options.memory.current
    if (this.stage !== 'choosing' || lastArea?.displayId !== this.display.id) return
    void this.take(moved(lastArea.area, this.display.bounds.x, this.display.bounds.y), false)
  }

  saveDropped(inputs: SaveInput[]): void {
    if (this.stage !== 'choosing' || !inputs.length) return
    if (inputs.length === 1) return this.saveWithoutPicture(inputs[0])
    this.clearScreen()
    const saves = inputs.map((input) => this.remember(this.options.engine.save(input)))
    this.showTick(saves[saves.length - 1])
    for (const saving of saves) saving.catch((error: unknown) => this.showFailure(error))
  }

  savePageMedia(input: SaveInput): Promise<Item> {
    const { engine } = this.options
    return this.remember(this.mediaBeingSaved ? engine.saveHeld(input) : engine.save(input))
  }

  remember(saving: Promise<Item>): Promise<Item> {
    this.saves.add(saving)
    void this.options.untilDone(saving).catch(() => {})
    return saving
  }

  async undoLastSave(): Promise<void> {
    const saving = this.saves.takeLast()
    if (!saving) return
    if (this.pages?.saving === saving) this.pages = null
    if (await this.takeBack(saving)) this.overlay.send('overlay:removed')
  }

  leaveOverlay(): void {
    if (this.stage !== 'choosing') return
    this.stage = 'resting'
    this.closeOverlay()
    this.showPages()
    this.showWaitingProblem()
    this.revealButton()
  }

  private closeOverlay(): void {
    this.overlay.send('overlay:clear')
    this.overlay.hide()
    this.parts.end()
    this.openingPicture = unavailable()
  }

  private async takeMedia(part: Part): Promise<boolean> {
    this.stage = 'taking'
    const [media, picture] = await Promise.all([this.options.browsers.mediaOf(part), this.openingPicture])
    if (!media) return false
    this.clearScreen()
    this.mediaBeingSaved++
    const saving = media.save()
    const isSaved = () => void this.mediaBeingSaved--
    saving.then(isSaved, isSaved)
    const item = this.options.untilDone(saving.then((saved) => saved.item))
    const look: SavedLook = { look: 'picture', thumb: thumbOf(crop(picture, part.bounds)) }
    if (media.how === 'file') this.openNote([item], look)
    else saving.then(({ message }) => this.openNote([item], look, message), (error: unknown) => this.showFailure(error))
    return true
  }

  private async take(area: Rect, addsPage: boolean, part?: Part, mode?: PickMode): Promise<void> {
    this.stage = 'taking'
    try {
      const picture = crop(this.isFrozen ? await this.openingPicture : await this.shootBehindOverlay(), area)
      const thumb = thumbOf(picture)
      const isWholeScreen = area.width === this.display.bounds.width && area.height === this.display.bounds.height
      const encoded = sleep(0).then(() => encode(picture, isWholeScreen))
      this.fly(thumb, area)
      if (addsPage) return this.addPage(thumb, encoded, () => this.savePicture('save', encoded, area, part, mode))
      this.openNote([this.remember(this.savePicture('saveHeld', encoded, area, part, mode))], { look: 'picture', thumb })
      if (mode === 'text' && this.note) void this.readWords(this.note)
    } catch (error) {
      this.stage = 'resting'
      this.closeOverlay()
      this.showFailure(error)
    }
  }

  private async shootBehindOverlay(): Promise<ScreenPicture> {
    this.overlay.makeInvisible()
    await sleep(TWO_FRAMES_MS)
    return shootDisplay(this.display)
  }

  private fly(thumb: string, area: Rect): void {
    const { openingPicture } = this
    this.overlay.window.setIgnoreMouseEvents(true)
    this.overlay.send('overlay:flight', { thumb, from: moved(area, -this.display.bounds.x, -this.display.bounds.y), to: this.pillCenterOnDisplay() })
    this.overlay.makeVisible()
    setTimeout(() => {
      if (this.openingPicture === openingPicture && !this.isQuitting) this.closeOverlay()
    }, FLIGHT_MS)
  }

  private async savePicture(how: 'save' | 'saveHeld', encoded: Promise<Uint8Array>, area: Rect, part?: Part, mode?: PickMode): Promise<Item> {
    const page = this.pageAround(area)
    const bytes = await encoded
    const found = part ? await this.parts.saveInputFor(part, bytes, mode) : null
    return this.options.engine[how]({ kind: 'image', bytes, ...(await page), ...found } as SaveInput)
  }

  private addPage(thumb: string, encoded: Promise<Uint8Array>, saveFirst: () => Promise<Item>): void {
    const { pages } = this
    if (pages) this.saves.forget(pages.saving)
    const saving = this.remember(pages
      ? pages.saving.then(async (item) => this.options.engine.addPages(item.id, [await encoded]))
      : saveFirst())
    this.pages = { saving, thumbs: [...(pages?.thumbs ?? []), thumb] }
    saving.catch((error: unknown) => {
      if (this.pages?.saving === saving) this.pages = null
      this.showFailure(error)
    })
    this.stage = 'resting'
    this.showPages()
    this.revealButton()
  }

  finishPages(): void {
    const { pages } = this
    if (!pages) return
    this.pages = null
    if (this.stage === 'choosing') {
      this.stage = 'resting'
      this.closeOverlay()
      this.revealButton()
    }
    this.showTick(pages.saving)
  }

  private saveWithoutPicture(input: SaveInput): void {
    this.closeOverlay()
    this.openNote([this.remember(this.options.engine.saveHeld(input))], lookOf(input))
  }

  async saveCopied(): Promise<void> {
    if (this.isReadingCopied) return
    this.isReadingCopied = true
    const { engine, readCopied } = this.options
    const copied = await readCopied().catch((error: unknown) => ({ error }))
    this.isReadingCopied = false
    const isBusy = ['opening', 'taking', 'recording'].includes(this.stage)
    if (!isBusy) {
      this.leaveOverlay()
      this.commitNote()
      this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      this.frontPage = Promise.resolve(NO_PAGE)
    }
    if ('error' in copied) return this.showFailure(copied.error)
    const saves = copied.saveWith((input) => engine[isBusy ? 'save' : 'saveHeld'](input)).map((saving) => this.remember(saving))
    if (!isBusy) return this.openNote(saves, copied.look)
    for (const saving of saves) saving.catch((error: unknown) => this.showFailure(error))
  }

  private openNote(saves: Promise<Item>[], saved: SavedLook, message = ''): void {
    const note = startNote(saves, (id, held) => { if (this.note === held) this.options.engine.holdAi(id) })
    this.note = note
    this.stage = 'noting'
    this.shownItem = saves[0]
    this.showDock({ view: 'note', saved, message }, true)
    this.revealButton()
    if (saved.look === 'picture' || saved.look === 'video') void this.offerExtension(note)
    let failures = 0
    for (const saving of saves) saving.catch((error: unknown) => {
      if (++failures === saves.length) {
        clearInterval(note.holding)
        if (this.note === note) {
          this.note = null
          this.stage = 'resting'
        }
      }
      this.showFailure(error)
    })
  }

  private async offerExtension(note: Note): Promise<void> {
    const { memory, lacksExtension } = this.options
    if (memory.current.extensionOffers >= MOST_EXTENSION_OFFERS || !(await this.frontPage).pageUrl || this.note !== note || !lacksExtension()) return
    memory.change({ extensionOffers: memory.current.extensionOffers + 1 })
    this.dock.send('dock:offer-extension')
  }

  private async readWords(note: Note): Promise<void> {
    const { engine } = this.options
    const tell = (words: ReadWords) => { if (this.note === note) this.dock.send('dock:words', words) }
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
    const { note } = this
    if (!note) return
    const hasChangedPrivacy = draft.isPrivate !== note.draft.isPrivate
    note.draft = draft
    if (!hasChangedPrivacy) return
    note.markingPrivate = note.markingPrivate.then(() => markPrivate(this.options.engine, note.saves, draft.isPrivate)).catch(() => {})
    void this.options.untilDone(note.markingPrivate)
  }

  closeNote(): void {
    const { note } = this
    if (!note) return
    this.commitNote()
    if (this.pages) this.showPages()
    else this.showTick(note.saves[0])
  }

  private commitNote(): void {
    const { note } = this
    if (!note) return
    this.note = null
    this.stage = 'resting'
    clearInterval(note.holding)
    const { engine, untilDone } = this.options
    untilDone(keepDraft(engine, note)).catch((error: unknown) => this.showFailure(error))
  }

  undoSave(): void {
    const { note } = this
    if (!note) return
    this.note = null
    this.stage = 'resting'
    clearInterval(note.holding)
    this.showDock({ view: 'removed' }, false)
    for (const saving of note.saves) {
      this.saves.forget(saving)
      void this.takeBack(saving).then(() => saving).then(({ id }) => this.options.engine.releaseAi(id), () => {})
    }
  }

  private async takeBack(saving: Promise<Item>): Promise<boolean> {
    const item = await saving.catch(() => null)
    if (!item) return false
    try {
      await this.options.untilDone(this.options.engine.moveToBin([item.id]))
      this.saves.forgetItem(item.id)
      return true
    } catch (error) {
      this.showFailure(error)
      return false
    }
  }

  openSavedItem(): void {
    void this.shownItem?.then(({ id }) => {
      this.dock.hide()
      this.options.openItem(id)
    }, () => {})
  }

  openSettings(): void {
    this.closeNote()
    this.options.openSettings()
  }

  dismissDock(): void {
    if (this.stage !== 'resting') return
    if (this.waitingProblems.length) return this.showWaitingProblem()
    if (this.pages) return this.showPages(false)
    this.restDock()
  }

  private restDock(): void {
    this.dock.hideNow()
  }

  async record(region: Rect | null): Promise<void> {
    if (this.stage !== 'choosing') return
    const onScreen = region && moved(region, this.display.bounds.x, this.display.bounds.y)
    if (!region && await this.takePlayingSound()) return
    this.beginRecording(onScreen, this.pageAround(onScreen ?? rectAround(screen.getCursorScreenPoint(), 1, 1)), RECORDING_LIMIT_MS)
  }

  private async takePlayingSound(): Promise<boolean> {
    this.stage = 'taking'
    const saved = await (await this.sound)?.save().catch(() => null)
    if (!saved) return false
    this.clearScreen()
    this.openNote([Promise.resolve(saved.item)], { look: 'words', words: saved.item.title || 'Sound' }, saved.message)
    return true
  }

  async recordForPage({ region, limitMs, page }: { region: Rect | null; limitMs: number; page: FrontPage }): Promise<{ finish(): void; saving: Promise<Item> }> {
    if (this.stage === 'noting') this.closeNote()
    if (this.stage !== 'resting') throw new Error('Crumbs is busy with something else.')
    if (!mayCaptureScreen()) {
      this.showProblem({ view: 'problem', problem: 'permission' })
      throw new Error('Crumbs can’t see your screen.')
    }
    let onScreen: Rect | null = null
    if (region) {
      this.display = screen.getDisplayNearestPoint(roundPoint(centerOf(region)))
      onScreen = intersection(region, this.display.bounds)
      if (!onScreen) throw new Error('This is not visible on the screen.')
    }
    const { promise: started, resolve, reject } = Promise.withResolvers<void>()
    const saved = Promise.withResolvers<Item>()
    saved.promise.catch(() => {})
    this.beginRecording(onScreen, Promise.resolve(page), limitMs, {
      started: resolve,
      saved: saved.resolve,
      failed: (error) => {
        reject(error)
        saved.reject(error)
      }
    })
    const { recording } = this
    await started
    return {
      finish: () => { if (this.recording === recording) this.dock.send('dock:stop-recording') },
      saving: saved.promise
    }
  }

  recordingStarted(): void {
    this.recording?.forPage?.started()
  }

  private beginRecording(onScreen: Rect | null, page: Promise<FrontPage>, limitMs: number, forPage?: ForPage): void {
    const { bounds } = this.display
    const region = onScreen && moved(onScreen, -bounds.x, -bounds.y)
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
    this.recording = { page, finish, forPage }
    this.stage = 'recording'
    void this.options.untilDone(finished)

    if (region) {
      this.parts.end()
      this.overlay.window.setIgnoreMouseEvents(true)
      this.overlay.send('overlay:recording', region)
      if (forPage) this.overlay.show(bounds, false)
    } else this.closeOverlay()
    if (!onScreen || !intersection(this.button.window.getBounds(), onScreen)) this.revealButton()
    else this.button.makeInvisible()

    const place = this.recorderPlace(onScreen)
    this.showDock({ view: 'recording', isSoundOnly: !region, isInsideRegion: place.isInsideRegion }, !forPage, place.bounds)
    const plan: RecordingPlan = {
      isSoundOnly: !region, limitMs, hidesPointer: !!forPage,
      screen: { width: bounds.width, height: bounds.height }, region: region ?? { x: 0, y: 0, width: 1, height: 1 }
    }
    this.dock.allowRecording()
      .then(() => this.dock.send('dock:record', plan), () => this.recordingFailed('The recording could not start.'))
  }

  private recorderPlace(region: Rect | null): { bounds: Rect; isInsideRegion: boolean } {
    const atBottomOf = ({ x, y, width, height }: Rect) =>
      rectAround({ x: x + width / 2, y: y + height - PILL_ABOVE_BOTTOM }, RECORDER.width, RECORDER.height)
    const { workArea } = this.display
    if (!region) return { bounds: atBottomOf(workArea), isInsideRegion: false }
    const beside = placeOutside(region, RECORDER, OUTLINE_GAP, workArea)
    if (beside) return { bounds: beside, isInsideRegion: false }
    const other = screen.getAllDisplays().find((display) => !intersection(display.bounds, region))
    return { bounds: atBottomOf(other?.workArea ?? workArea), isInsideRegion: !other }
  }

  hideRecorder(): void {
    if (this.stage === 'recording') this.dock.makeInvisible()
  }

  recorded(result: Recorded): void {
    const { recording } = this
    if (!recording) return
    const saving = this.remember(recording.page.then((page) => {
      const { engine } = this.options
      return !recording.forPage || this.mediaBeingSaved ? engine.saveHeld({ ...result, ...page }) : engine.save({ ...result, ...page })
    }))
    this.endRecording()
    if (recording.forPage) {
      this.restDock()
      this.showWaitingProblem()
      saving.then(recording.forPage.saved, recording.forPage.failed)
    } else if (!this.isQuitting) this.openNote([saving], { look: result.kind })
    void saving.then(recording.finish, recording.finish)
  }

  recordingFailed(message: string): void {
    const { recording } = this
    if (!recording) return
    recording.finish()
    this.endRecording()
    if (!recording.forPage) return this.showProblem({ view: 'problem', problem: 'failed', message })
    this.restDock()
    this.showWaitingProblem()
    recording.forPage.failed(new Error(message))
  }

  cancelRecording(): void {
    const { recording } = this
    if (!recording) return
    recording.finish()
    this.endRecording()
    if (!recording.forPage) {
      this.dock.hideNow()
      return void this.open()
    }
    this.restDock()
    this.showWaitingProblem()
    recording.forPage.failed(new Error('Recording cancelled.'))
  }

  private clearScreen(): void {
    this.stage = 'resting'
    this.closeOverlay()
    this.revealButton()
  }

  private endRecording(): void {
    this.recording = null
    this.clearScreen()
  }

  finishForQuit(): void {
    this.isQuitting = true
    if (this.stage === 'recording') this.dock.send('dock:stop-recording')
    this.commitNote()
    void this.options.untilDone(this.options.memory.settled())
  }

  destroy(): void {
    this.isQuitting = true
    this.parts.end()
    this.detectedParts.close()
    closeDesktop()
    for (const surface of [this.button, this.overlay, this.dock]) surface.destroy()
  }

  async answerDrag(): Promise<void> {
    if (!isX11Session()) return
    for (const step of [1, -1]) {
      await sleep(DRAG_ANSWER_MS)
      await nudgePointer(step)
    }
  }

  tellProblem(message: string): void {
    this.leaveOverlay()
    this.showProblem({ view: 'problem', problem: 'failed', message })
  }

  tellTakenShortcut(accelerator: string): void {
    this.showProblem({ view: 'problem', problem: 'shortcut', accelerator })
  }

  moveButtonBy(dx: number, dy: number): void {
    const [x, y] = this.button.window.getPosition()
    this.button.window.setPosition(Math.round(x + dx), Math.round(y + dy))
  }

  finishMovingButton(): void {
    this.placeButton(this.buttonCenter())
    this.options.memory.change({ buttonCenter: this.buttonCenter() })
  }

  setSolidAreas(areas: Rect[]): void {
    if (process.platform !== 'darwin') this.dock.window.setShape(areas)
  }

  setPointerOverSolid(isOver: boolean): void {
    if (process.platform === 'darwin') this.dock.window.setIgnoreMouseEvents(!isOver, { forward: true })
  }

  private showDock(view: DockView, takesFocus: boolean, bounds = this.dockBounds()): void {
    if (this.isQuitting) return
    if (!takesFocus && this.dock.isVisible) this.dock.hideNow()
    this.dock.send('dock:view', view)
    this.dock.show(bounds, takesFocus)
  }

  private showTick(saving: Promise<Item>): void {
    this.shownItem = saving
    this.showDock({ view: 'saved' }, false)
  }

  private showPages(takesFocus = true): void {
    if (this.pages) this.showDock({ view: 'pages', thumbs: this.pages.thumbs }, takesFocus)
  }

  private showFailure(error: unknown): void {
    this.showProblem({ view: 'problem', problem: 'failed', message: error instanceof Error && error.message ? error.message : NOT_SAVED })
  }

  private showProblem(problem: Problem): void {
    if (this.stage !== 'resting') return void this.waitingProblems.push(problem)
    this.showDock(problem, false)
    this.revealButton()
  }

  private showWaitingProblem(): void {
    const problem = this.waitingProblems.shift()
    if (problem) this.showProblem(problem)
  }

  private async pageAround(area: Rect): Promise<FrontPage> {
    const { frontPage } = this
    const page = await this.options.browsers.pageAt(centerOf(area))
    if (page) return page
    const window = process.platform === 'linux' ? this.windowParts.windowAt(centerOf(area)) : null
    return window ? pageOfWindow(window) : Promise.race([frontPage, sleep(FRONT_PAGE_DEADLINE_MS, NO_PAGE)])
  }

  readMedia(bytes: Uint8Array, mime: string, name: string): Promise<SaveInput> {
    const request = randomUUID()
    const { promise, resolve } = Promise.withResolvers<SaveInput>()
    const { webContents } = this.button.window
    const asFile = setTimeout(() => finish({ kind: 'file', bytes, name, mime }), READ_MEDIA_DEADLINE_MS)
    const onAnswer = (_event: unknown, answered: string, facts: object) => { if (answered === request) finish({ ...facts, bytes } as SaveInput) }
    const finish = (input: SaveInput) => {
      clearTimeout(asFile)
      webContents.ipc.off('media:facts', onAnswer)
      resolve(input)
    }
    webContents.ipc.on('media:facts', onAnswer)
    this.button.send('media:read', { request, bytes, mime, name })
    return promise
  }

  private dockBounds(): Rect {
    const { x, y, width, height } = this.display.workArea
    return { x: Math.round(x + width / 2 - DOCK.width / 2), y: y + height - DOCK.height, ...DOCK }
  }

  private pillCenterOnDisplay(): Point {
    const { x, y, width, height } = this.dockBounds()
    return this.onDisplay({ x: x + width / 2, y: y + height - PILL_ABOVE_BOTTOM })
  }

  private onDisplay(point: Point): Point {
    return { x: point.x - this.display.bounds.x, y: point.y - this.display.bounds.y }
  }

  private revealButton(): void {
    if (!this.showsButton) return this.button.hide()
    if (this.button.isVisible) this.button.makeVisible()
    else this.button.show(this.button.window.getBounds(), false)
  }

  isPointerOnButton(): boolean {
    return this.showsButton && this.button.isVisible && contains(this.button.window.getBounds(), screen.getCursorScreenPoint())
  }

  private buttonCenter(): Point {
    return centerOf(this.button.window.getBounds())
  }

  private placeButton(center: Point): void {
    const area = screen.getDisplayNearestPoint({ x: Math.round(center.x), y: Math.round(center.y) }).workArea
    this.button.window.setBounds(keepInside(rectAround(center, BUTTON, BUTTON), area))
  }

  private defaultButtonCenter(): Point {
    const { workArea } = screen.getPrimaryDisplay()
    return { x: workArea.x + workArea.width - 60, y: workArea.y + workArea.height / 2 }
  }

  private async leaveWhenFocusMoved(): Promise<void> {
    const { openingPicture } = this
    if (this.stage !== 'choosing') return
    await sleep(FOCUS_SETTLE_MS)
    if (this.stage === 'choosing' && this.openingPicture === openingPicture && !this.isQuitting && !this.overlay.window.isFocused()) this.leaveOverlay()
  }

  private closeFromOutside(name: SurfaceName): void {
    if (name === 'overlay') this.leaveOverlay()
    if (name !== 'dock') return
    if (this.stage === 'recording') this.dock.send('dock:stop-recording')
    else if (this.note) this.closeNote()
    else if (this.pages) this.finishPages()
    else this.dock.hide()
  }

  private recoverFrom(name: SurfaceName): void {
    if (name === 'button') return this.revealButton()
    if (name === 'overlay') return this.leaveOverlay()
    if (this.stage === 'recording') this.recordingFailed('The recording stopped unexpectedly.')
    else this.commitNote()
  }
}
