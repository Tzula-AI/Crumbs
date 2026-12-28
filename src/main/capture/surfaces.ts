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

export class Surface {
  readonly window: BrowserWindow
  private hiding: NodeJS.Timeout | undefined
  private isShown = false
  private isLoaded = false
  private isRestarting = false
  private loading: Promise<void>

  constructor(private readonly name: SurfaceName, options: SurfaceOptions) {
    const { width, height, focusable } = options
    const type = NATIVE_TYPE[process.platform]
    this.window = new BrowserWindow({
      width, height, focusable, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
      acceptFirstMouse: true, backgroundColor: '#00000000', title: 'Crumbs capture', ...(type ? { type } : {}),
      webPreferences: { ...securePreferences, preload: join(import.meta.dirname, '../preload/index.cjs'), backgroundThrottling: false }
    })
    this.window.setAlwaysOnTop(true, 'screen-saver')
    this.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    this.window.on('close', (event) => {
      if (options.mayClose()) return
      event.preventDefault()
      options.onCloseRequest()
    })
    keepOnOwnPages(this.window)
    this.window.webContents.on('render-process-gone', () => {
      if (options.mayClose()) return
      if (!this.isRestarting) {
        this.hideNow()
        options.onCrash()
      }
      this.isRestarting = false
      this.loading = this.load()
    })
    this.loading = this.load()
  }

  private async load(): Promise<void> {
    this.isLoaded = false
    await loadPage(this.window, 'capture', this.name).catch(() => {})
    this.isLoaded = true
  }

  freeMemory(): void {
    this.isRestarting = true
    this.window.webContents.forcefullyCrashRenderer()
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
      if (!this.window.isDestroyed()) this.window.hide()
    }, FADE_OUT_FRAMES_MS)
  }

  hideNow(): void {
    clearTimeout(this.hiding)
    this.isShown = false
    this.window.setOpacity(0)
    this.window.hide()
  }

  send(channel: string, value?: unknown): void {
    if (this.window.isDestroyed()) return
    if (this.isLoaded) return this.window.webContents.send(channel, value)
    void this.loading.then(() => {
      if (!this.window.isDestroyed()) this.window.webContents.send(channel, value)
    })
  }

  destroy(): void {
    clearTimeout(this.hiding)
    this.window.destroy()
  }
}
