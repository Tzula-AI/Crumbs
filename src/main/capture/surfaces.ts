import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import type { Rect } from '@shared/capture'
import { keepOnOwnPages, loadPage, securePreferences } from '../windows'

export type SurfaceName = 'overlay' | 'dock' | 'button'

interface SurfaceOptions {
  width: number
  height: number
  focusable: boolean
  mayClose(): boolean
  onCloseRequest(): void
  onCrash(): void
}

const FADE_OUT_FRAMES_MS = 60
const NATIVE_TYPE = { darwin: 'panel', linux: 'toolbar' } as Record<string, string | undefined>

interface Page {
  window: BrowserWindow
  isLoaded: boolean
  loading: Promise<void>
}

export class Surface {
  private page: Page
  private freshPage: Page | null = null
  private hiding: NodeJS.Timeout | undefined
  private isShown = false

  constructor(private readonly name: SurfaceName, private readonly options: SurfaceOptions) {
    this.page = this.openPage()
  }

  get window(): BrowserWindow {
    return this.page.window
  }

  private openPage(): Page {
    const { width, height, focusable, mayClose, onCloseRequest, onCrash } = this.options
    const type = NATIVE_TYPE[process.platform]
    const window = new BrowserWindow({
      width, height, focusable, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
      acceptFirstMouse: true, backgroundColor: '#00000000', title: 'Crumbs capture', ...(type ? { type } : {}),
      webPreferences: { ...securePreferences, preload: join(import.meta.dirname, '../preload/index.cjs'), backgroundThrottling: false }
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
    }
    window.webContents.on('render-process-gone', () => {
      if (mayClose() || window.isDestroyed()) return
      page.loading = load()
      if (this.page !== page) return
      this.hideNow()
      onCrash()
    })
    page.loading = load()
    return page
  }

  freeMemory(): void {
    if (this.freshPage || this.options.mayClose()) return
    const fresh = this.openPage()
    this.freshPage = fresh
    void fresh.loading.then(() => this.useFreshPage())
  }

  private useFreshPage(): void {
    const { freshPage, page: old } = this
    if (!freshPage?.isLoaded || this.isShown || this.options.mayClose()) return
    clearTimeout(this.hiding)
    this.freshPage = null
    this.page = freshPage
    old.window.destroy()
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
    this.isShown = true
    this.window.setBounds(bounds)
    this.window.setOpacity(1)
    if (!takesFocus) return this.window.showInactive()
    this.window.show()
    this.window.focus()
  }

  makeInvisible(): void {
    this.window.setOpacity(0)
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
      if (this.window.isDestroyed()) return
      this.window.hide()
      this.useFreshPage()
    }, FADE_OUT_FRAMES_MS)
  }

  hideNow(): void {
    clearTimeout(this.hiding)
    this.isShown = false
    this.window.setOpacity(0)
    this.window.hide()
    this.useFreshPage()
  }

  send(channel: string, value?: unknown): void {
    const { page } = this
    if (page.window.isDestroyed()) return
    if (page.isLoaded) return page.window.webContents.send(channel, value)
    void page.loading.then(() => {
      if (!page.window.isDestroyed()) page.window.webContents.send(channel, value)
    })
  }

  owns(contents: Electron.WebContents): boolean {
    return !this.window.isDestroyed() && this.window.webContents === contents
  }

  destroy(): void {
    clearTimeout(this.hiding)
    this.freshPage?.window.destroy()
    this.window.destroy()
  }
}
