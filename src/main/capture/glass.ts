import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'

type AddGlass = (nativeView: Buffer, size: number, shade: number) => boolean

const ORB = 44
const SHADE = 0.24
const SETTLED_MS = 5000
const FIRST_WITH_GLASS = 26

export function addGlass(window: BrowserWindow): boolean {
  if (process.platform !== 'darwin' || Number.parseInt(process.getSystemVersion(), 10) < FIRST_WITH_GLASS) return false
  const trying = join(app.getPath('userData'), 'glass-trying')
  const attempt = `${app.getVersion()} on ${process.getSystemVersion()}`
  if (existsSync(trying) && readFileSync(trying, 'utf8') === attempt) return false
  try {
    writeFileSync(trying, attempt)
    const settle = () => rmSync(trying, { force: true })
    setTimeout(settle, SETTLED_MS)
    app.once('will-quit', settle)
    const folder = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '../../resources')
    const loaded: { exports: unknown } = { exports: {} }
    process.dlopen(loaded, join(folder, 'glass', `${process.arch}.node`))
    return (loaded.exports as AddGlass)(window.getNativeWindowHandle(), ORB, SHADE)
  } catch (error) {
    console.error('The glass button is drawn instead:', error instanceof Error ? error.message : error)
    return false
  }
}
