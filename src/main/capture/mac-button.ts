import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'

interface NativeButton {
  addGlass(nativeView: Buffer, size: number, shade: number): boolean
  preventActivation(nativeView: Buffer): boolean
}

const ORB = 44
const SHADE = 0.24
const SETTLED_MS = 5000
const FIRST_WITH_GLASS = 26

export function prepareMacButton(window: BrowserWindow): { hasGlass: boolean } {
  if (process.platform !== 'darwin') return { hasGlass: false }
  const trying = join(app.getPath('userData'), 'button-trying')
  const attempt = `${app.getVersion()} on ${process.getSystemVersion()}`
  try {
    if (existsSync(trying) && readFileSync(trying, 'utf8') === attempt) return { hasGlass: false }
    writeFileSync(trying, attempt)
    const settle = () => rmSync(trying, { force: true })
    setTimeout(settle, SETTLED_MS)
    app.once('will-quit', settle)
    const native = loadNative()
    const view = window.getNativeWindowHandle()
    if (!native.preventActivation(view)) console.error('A click on the button may bring Crumbs to the front.')
    return { hasGlass: Number.parseInt(process.getSystemVersion(), 10) >= FIRST_WITH_GLASS && native.addGlass(view, ORB, SHADE) }
  } catch (error) {
    console.error('The button is drawn instead:', error instanceof Error ? error.message : error)
    return { hasGlass: false }
  }
}

function loadNative(): NativeButton {
  const folder = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '../../resources')
  const loaded: { exports: unknown } = { exports: {} }
  process.dlopen(loaded, join(folder, 'mac', `${process.arch}.node`))
  return loaded.exports as NativeButton
}
