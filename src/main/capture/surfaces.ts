import { join } from 'node:path'
import { BrowserWindow, type Session } from 'electron'
import type { Rect } from '@shared/capture'
import { keepOnOwnPages, loadPage, securePreferences } from '../windows'

export type SurfaceName = 'overlay' | 'dock' | 'button'

interface SurfaceOptions {
  width: number
  height: number
  focusable: boolean
  closesAtRest: boolean
  pages: Session
  mayClose(): boolean
  onCloseRequest(): void
  onCrash(): void
}

const FADE_OUT_FRAMES_MS = 60
const REST_MS = 30_000
const NATIVE_TYPE = { darwin: 'panel', linux: 'toolbar' } as Record<string, string | undefined>

interface Page {
  window: BrowserWindow
  isLoaded: boolean
  loading: Promise<void>
}

export class Surface {
  private openedPage: Page | null = null
  private hiding: NodeJS.Timeout | undefined
  private resting: NodeJS.Timeout | undefined
  private isShown = false
  private look = ''

  constructor(private readonly name: SurfaceName, private readonly options: SurfaceOptions) {
    if (!options.closesAtRest) this.openedPage = this.openPage()
  }

  private get page(): Page {
    return (this.openedPage ??= this.openPage())
  }

  get window(): BrowserWindow {
    return this.page.window
  }

  get nativeId(): number | null {
    return this.openedPage?.window.getNativeWindowHandle().readUInt32LE(0) ?? null
  }

  prepare(): void {
    void this.page
    this.rest()
  }

  private rest(): void {
    clearTimeout(this.resting)
    if (!this.options.closesAtRest) return
    this.resting = setTimeout(() => {
      if (this.isShown || this.options.mayClose()) return
      const page = this.openedPage
      this.openedPage = null
      page?.window.destroy()
    }, REST_MS)
  }

  private openPage(): Page {
    const { width, height, focusable, pages, mayClose, onCloseRequest, onCrash } = this.options
    const type = NATIVE_TYPE[process.platform]
    const window = new BrowserWindow({
      width, height, focusable, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
      acceptFirstMouse: true, backgroundColor: '#00000000', title: 'Crumbs capture', ...(type ? { type } : {}),
      webPreferences: { ...securePreferences, session: pages, preload: join(import.meta.dirname, '../preload/index.cjs'), backgroundThrottling: false }
    })
    window.setAlwaysOnTop(true, 'screen-saver')
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    window.on('close', (event) => {
      if (mayClose()) return
      event.preventDefault()
      onCloseRequest()
    })
    keepOnOwnPages(window)
    const page: Page = { window, isLoaded: false, loading: Promise.resolve() }
    const load = async () => {
      page.isLoaded = false
      await loadPage(window, 'capture', this.name).catch(() => {})
      page.isLoaded = true
      if (this.look) window.webContents.send('surface:look', this.look)
    }
    window.webContents.on('render-process-gone', () => {
      if (mayClose() || window.isDestroyed()) return
      page.loading = load()
      if (this.openedPage !== page) return
      this.hideNow()
      onCrash()
    })
    page.loading = load()
    return page
  }

  async allowRecording(): Promise<void> {
    const { page } = this
    if (!page.isLoaded) await page.loading
    await page.window.webContents.executeJavaScript('undefined', true)
  }

  get isVisible(): boolean {
    return this.isShown
  }

  show(bounds: Rect, takesFocus: boolean): void {
    clearTimeout(this.hiding)
    clearTimeout(this.resting)
    this.isShown = true
    this.window.setBounds(bounds)
    this.window.setOpacity(1)
    if (!takesFocus) return this.window.showInactive()
    this.window.show()
    this.window.focus()
  }

  makeInvisible(): void {
    if (this.isShown) this.window.setOpacity(0)
  }

  makeVisible(): void {
    if (this.isShown) this.window.setOpacity(1)
  }

  hide(): void {
    if (!this.isShown) return
    this.isShown = false
    this.window.setOpacity(0)
    clearTimeout(this.hiding)
    this.hiding = setTimeout(() => {
      if (!this.window.isDestroyed()) this.window.hide()
    }, FADE_OUT_FRAMES_MS)
    this.rest()
  }

  hideNow(): void {
    clearTimeout(this.hiding)
    this.isShown = false
    if (!this.openedPage) return
    this.window.setOpacity(0)
    this.window.hide()
    this.rest()
  }

  send(channel: string, value?: unknown): void {
    const { page } = this
    if (page.window.isDestroyed()) return
    if (page.isLoaded) return page.window.webContents.send(channel, value)
    void page.loading.then(() => {
      if (!page.window.isDestroyed()) page.window.webContents.send(channel, value)
    })
  }

  markAs(look: string): void {
    this.look = look
    if (this.openedPage?.isLoaded) this.send('surface:look', look)
  }

  owns(contents: Electron.WebContents): boolean {
    const window = this.openedPage?.window
    return !!window && !window.isDestroyed() && window.webContents === contents
  }

  destroy(): void {
    clearTimeout(this.hiding)
    clearTimeout(this.resting)
    this.openedPage?.window.destroy()
  }
}
