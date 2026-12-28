import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import type { GlassArea } from '@shared/capture'

interface NativeGlass {
  setGlass(nativeView: Buffer, areas: Float64Array, shade: number): boolean
  preventActivation(nativeView: Buffer): boolean
}

const SHADE = 0.24
const SETTLED_MS = 5000
const FIRST_WITH_GLASS = 26
const MOST_AREAS = 8

export class MacGlass {
  private readonly native: NativeGlass | null
  readonly isAvailable: boolean

  constructor() {
    this.native = process.platform === 'darwin' ? loadUnlessItCrashed() : null
    this.isAvailable = this.native !== null && Number.parseInt(process.getSystemVersion(), 10) >= FIRST_WITH_GLASS
  }

  keepInBackground(window: BrowserWindow): void {
    if (this.native && !this.native.preventActivation(window.getNativeWindowHandle())) console.error('A click on the button may bring Crumbs to the front.')
  }

  put(window: BrowserWindow, areas: readonly GlassArea[]): boolean {
    if (!this.native || !this.isAvailable) return false
    const numbers = areas.slice(0, MOST_AREAS).flatMap(({ x, y, width, height, radius }) => [x, y, width, height, radius])
    return numbers.every(Number.isFinite) && this.native.setGlass(window.getNativeWindowHandle(), Float64Array.from(numbers), SHADE)
  }
}

function loadUnlessItCrashed(): NativeGlass | null {
  const trying = join(app.getPath('userData'), 'glass-trying')
  const attempt = `${app.getVersion()} on ${process.getSystemVersion()}`
  try {
    if (existsSync(trying) && readFileSync(trying, 'utf8') === attempt) return null
    writeFileSync(trying, attempt)
    const settle = () => rmSync(trying, { force: true })
    setTimeout(settle, SETTLED_MS)
    app.once('will-quit', settle)
    const folder = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '../../resources')
    const loaded: { exports: unknown } = { exports: {} }
    process.dlopen(loaded, join(folder, 'mac', `${process.arch}.node`))
    return loaded.exports as NativeGlass
  } catch (error) {
    console.error('Glass is drawn instead:', error instanceof Error ? error.message : error)
    return null
  }
}
