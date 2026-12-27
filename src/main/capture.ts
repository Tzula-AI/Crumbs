import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BrowserWindow, screen, type NativeImage } from 'electron'
import type { CaptureOpening, Item, PlayingSong, SaveInput, Shot } from '@shared/types'
import { centerOf, contains, keepInside, rectAround, type Point } from './geometry'
import { readFrontPage, readPlayingSong, type FrontPage } from './mac-context'
import { mayCaptureScreen, shootChosenArea, shootScreenUnderPointer } from './screenshot'
import { loadPage, securePreferences } from './windows'

const BUTTON = 72
const PANEL = { width: 480, height: 264 }
const HIDE_SETTLE_MS = 60
const PREVIEW_WIDTH = 320
const SAVED_LINGER_MS = 900
const READABLE_BY_AI_BYTES = 3.6 * 1024 * 1024

type State = 'closed' | 'opening' | 'open' | 'saving' | 'saved'

export interface CaptureOptions {
  save(input: SaveInput): Promise<Item>
  loadPosition(): Point | null
  storePosition(center: Point): void
}

export class Capture {
  private button: BrowserWindow
  private panel: BrowserWindow
  private state: State = 'closed'
  private showButton = false
  private shot: NativeImage | null = null
  private isArea = false
  private page: Promise<FrontPage> = readNothing()
  private song: Promise<PlayingSong | null> = Promise.resolve(null)
  private closeTimer: NodeJS.Timeout | undefined
  private isNewSession = true
  private isQuitting = false

  constructor(private options: CaptureOptions) {
    this.button = this.floatingWindow(BUTTON, BUTTON, 'button', false)
    this.panel = this.floatingWindow(PANEL.width, PANEL.height, 'panel', true)
    this.panel.on('blur', () => {
      if (this.state === 'open') this.close()
    })
    for (const window of [this.button, this.panel]) {
      window.on('close', (event) => {
        if (this.isQuitting) return
        event.preventDefault()
        if (this.state === 'open') this.close()
      })
    }
    this.placeButton(options.loadPosition() ?? this.defaultPosition())
    screen.on('display-removed', () => this.placeButton(this.buttonCenter()))
    screen.on('display-metrics-changed', () => this.placeButton(this.buttonCenter()))
  }

  setButtonVisible(visible: boolean): void {
    this.showButton = visible
    if (this.state === 'closed') this.revealButton()
  }

  owns(contents: Electron.WebContents): boolean {
    return [this.button, this.panel].some((window) => !window.isDestroyed() && window.webContents === contents)
  }

  async openWithScreen(): Promise<void> {
    if (this.state === 'open') return this.close()
    await this.openWith(async () => {
      await this.hideOwnWindows()
      return shootScreenUnderPointer()
    }, false)
  }

  async openWithArea(): Promise<void> {
    await this.openWith(async () => {
      await this.hideOwnWindows()
      return shootChosenArea()
    }, true)
  }

  close(): void {
    if (this.state === 'saving' || this.state === 'opening') return
    this.reset()
  }

  private reset(): void {
    clearTimeout(this.closeTimer)
    this.state = 'closed'
    this.shot = null
    this.isNewSession = true
    this.panel.hide()
    this.revealButton()
  }

  playingSong(): Promise<PlayingSong | null> {
    return this.song
  }

  async submit({ note, use }: { note: string; use: 'shot' | 'song' | 'note' }): Promise<Item> {
    if (this.state !== 'open') throw new Error('Nothing to save yet.')
    this.state = 'saving'
    try {
      const item = await this.options.save(await this.inputFor(note.trim(), use))
      this.state = 'saved'
      this.panel.webContents.send('capture:saved')
      this.closeTimer = setTimeout(() => this.close(), SAVED_LINGER_MS)
      return item
    } catch (error) {
      this.state = 'open'
      throw error
    }
  }

  moveButtonBy(dx: number, dy: number): void {
    const [x, y] = this.button.getPosition()
    this.button.setPosition(Math.round(x + dx), Math.round(y + dy))
  }

  finishMovingButton(): void {
    this.placeButton(this.buttonCenter())
    this.options.storePosition(this.buttonCenter())
  }

  allowClosing(): void {
    this.isQuitting = true
  }

  destroy(): void {
    this.allowClosing()
    clearTimeout(this.closeTimer)
    this.button.destroy()
    this.panel.destroy()
  }

  private async inputFor(note: string, use: 'shot' | 'song' | 'note'): Promise<SaveInput> {
    if (use === 'song') {
      const song = await this.song
      if (!song) throw new Error('No song is playing.')
      return { kind: 'music', note, ...song }
    }
    if (use === 'note' || !this.shot) {
      if (!note) throw new Error('Write something to save.')
      return { kind: 'text', text: note }
    }
    const picture = this.shot
    const page = await Promise.race([this.page, sleep(1500).then(readNothing)])
    return { kind: 'image', bytes: encode(picture, this.isArea), note, ...page }
  }

  private async openWith(shoot: () => Promise<NativeImage | 'cancelled'>, isArea: boolean): Promise<void> {
    if (this.state === 'opening' || this.state === 'saving') return
    clearTimeout(this.closeTimer)
    const previousShot = this.state === 'open' ? this.shot : null
    const wasOpen = this.state === 'open'
    this.state = 'opening'
    if (!wasOpen) {
      this.page = readFrontPage()
      this.song = readPlayingSong()
    }
    let shot: Shot
    try {
      const picture = await shoot()
      if (picture === 'cancelled') {
        if (!wasOpen) return this.reset()
        this.shot = previousShot
      } else {
        this.shot = picture
        this.isArea = isArea
      }
      shot = { previewDataUrl: this.shot?.resize({ width: PREVIEW_WIDTH }).toDataURL() ?? '', error: null }
    } catch {
      this.shot = null
      shot = { previewDataUrl: '', error: mayCaptureScreen() ? 'failed' : 'permission' }
    }
    try {
      this.showPanel(shot)
    } catch (error) {
      this.reset()
      throw error
    }
  }

  private showPanel(shot: Shot): void {
    const pointer = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(pointer)
    const anchor = this.showButton && contains(display.bounds, this.buttonCenter())
      ? this.buttonCenter()
      : { x: display.workArea.x + display.workArea.width / 2, y: display.workArea.y + display.workArea.height * 0.72 }
    const bounds = keepInside(rectAround(anchor, PANEL.width, PANEL.height), display.workArea)
    this.panel.setBounds(bounds)
    const opening: CaptureOpening = { shot, isNewSession: this.isNewSession, buttonCenter: { x: anchor.x - bounds.x, y: anchor.y - bounds.y } }
    this.panel.webContents.send('capture:opened', opening)
    this.isNewSession = false
    this.panel.setOpacity(1)
    this.panel.show()
    this.panel.focus()
    this.state = 'open'
    this.button.hide()
  }

  private async hideOwnWindows(): Promise<void> {
    const visible = [this.button, this.panel].filter((window) => window.isVisible())
    for (const window of visible) window.hide()
    if (visible.length) await sleep(HIDE_SETTLE_MS)
  }

  private revealButton(): void {
    if (this.showButton) this.button.showInactive()
    else this.button.hide()
  }

  private buttonCenter(): Point {
    return centerOf(this.button.getBounds())
  }

  private placeButton(center: Point): void {
    const area = screen.getDisplayNearestPoint({ x: Math.round(center.x), y: Math.round(center.y) }).workArea
    this.button.setBounds(keepInside(rectAround(center, BUTTON, BUTTON), area))
  }

  private defaultPosition(): Point {
    const { workArea } = screen.getPrimaryDisplay()
    return { x: workArea.x + workArea.width - 60, y: workArea.y + workArea.height / 2 }
  }

  private floatingWindow(width: number, height: number, part: string, focusable: boolean): BrowserWindow {
    const window = new BrowserWindow({
      width, height, focusable, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      acceptFirstMouse: true, backgroundColor: '#00000000', title: 'Magpie capture',
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { ...securePreferences, preload: join(import.meta.dirname, '../preload/index.cjs'), backgroundThrottling: false }
    })
    window.setAlwaysOnTop(true, 'screen-saver')
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    void loadPage(window, 'capture', part)
    return window
  }
}

function encode(picture: NativeImage, lossless: boolean): Uint8Array {
  const candidates = [...(lossless ? [() => picture.toPNG()] : []), () => picture.toJPEG(92), () => picture.toJPEG(80)]
  for (const candidate of candidates) {
    const bytes = candidate()
    if (bytes.length < READABLE_BY_AI_BYTES) return bytes
  }
  return picture.toJPEG(70)
}

const readNothing = async (): Promise<FrontPage> => ({ pageUrl: '', pageTitle: '', source: '' })
