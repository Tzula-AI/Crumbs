import { setTimeout as sleep } from 'node:timers/promises'
import { BrowserWindow, desktopCapturer, nativeImage, screen, type NativeImage } from 'electron'
import type { Rect } from '@shared/capture'
import { mayCaptureScreen, shootDisplay } from '../screenshot'
import { listMacWindows } from './mac-windows'
import { cutOut, encode } from './picture'
import type { Surface } from './surfaces'
import { isX11Session, windowsFrontToBack } from './x11/desktop'

export const TWO_FRAMES_MS = 40

export async function captureForAgent(target: 'screen' | 'window', area: Rect | undefined, busy: boolean, surfaces: Surface[]): Promise<Uint8Array> {
  if (busy) throw new Error('Crumbs is busy with another capture. Try again when it finishes.')
  if (!mayCaptureScreen()) throw new Error('Allow Crumbs to record the screen in System Settings, Privacy & Security, then reopen Crumbs.')
  if (process.platform === 'linux' && !isX11Session()) throw new Error('Automatic capture needs an X11 desktop on Linux.')
  try {
    for (const surface of surfaces) surface.makeInvisible()
    await sleep(TWO_FRAMES_MS)
    const image = target === 'screen' ? await displayImage(area) : await frontWindow()
    return encode(image, target === 'screen' && !area)
  } finally {
    for (const surface of surfaces) surface.makeVisible()
  }
}

async function displayImage(area?: Rect): Promise<NativeImage> {
  const picture = await shootDisplay(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()))
  const { width, height, bgra } = picture
  if (!area) return nativeImage.createFromBitmap(bgra, { width, height })
  if (area.x < 0 || area.y < 0 || area.width < 1 || area.height < 1 || area.x + area.width > width || area.y + area.height > height) {
    throw new Error(`The area must fit inside the ${width} by ${height} pixel display.`)
  }
  return nativeImage.createFromBitmap(cutOut(picture, area), { width: area.width, height: area.height })
}

async function frontWindow(): Promise<NativeImage> {
  const own = new Set(BrowserWindow.getAllWindows().map((window) => window.getNativeWindowHandle().readUInt32LE()))
  const front = process.platform === 'darwin' ? (await listMacWindows())[0]
    : isX11Session() ? (await windowsFrontToBack(own)).find(({ isPanel }) => !isPanel) : undefined
  const problem = 'Crumbs could not capture the front window of another app.'
  if (!front && process.platform !== 'win32') throw new Error(problem)
  const display = front && process.platform === 'darwin' ? screen.getDisplayMatching(front.bounds) : screen.getPrimaryDisplay()
  const scale = front && isX11Session() ? 1 : display.scaleFactor
  const bounds = front?.bounds ?? display.bounds
  const thumbnailSize = { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize })
  const source = sources.find(({ id }) => {
    const number = Number(id.split(':')[1])
    return front ? number === front.id : number > 0 && !own.has(number)
  })
  if (!source || source.thumbnail.isEmpty()) throw new Error(problem)
  return source.thumbnail
}
