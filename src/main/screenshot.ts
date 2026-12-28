import { desktopCapturer, systemPreferences, type Display } from 'electron'
import type { PermissionState } from '@shared/types'
import type { ScreenPicture } from './capture/picture'
import { isX11Session, readPixels } from './capture/x11/desktop'

export function screenPermission(): PermissionState {
  if (process.platform !== 'darwin') return 'not-needed'
  const status = systemPreferences.getMediaAccessStatus('screen')
  if (status === 'granted') return 'granted'
  return status === 'denied' || status === 'restricted' ? 'denied' : 'unknown'
}

export const mayCaptureScreen = () => ['granted', 'not-needed'].includes(screenPermission())

export async function askForScreenPermission(): Promise<void> {
  await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => [])
}

export async function screenSource(display: Display, thumbnailSize = { width: 1, height: 1 }): Promise<Electron.DesktopCapturerSource> {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
  const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0]
  if (!source) throw new Error('The screen could not be captured.')
  return source
}

export async function shootDisplay(display: Display): Promise<ScreenPicture> {
  const { bounds, scaleFactor: scale, nativeOrigin } = display
  const width = Math.round(bounds.width * scale)
  const height = Math.round(bounds.height * scale)
  if (isX11Session()) {
    const origin = nativeOrigin ?? { x: bounds.x * scale, y: bounds.y * scale }
    try {
      return { bounds, scale, ...(await readPixels({ x: Math.round(origin.x), y: Math.round(origin.y), width, height })) }
    } catch {
      return shootWithChromium(display, width, height)
    }
  }
  return shootWithChromium(display, width, height)
}

async function shootWithChromium(display: Display, width: number, height: number): Promise<ScreenPicture> {
  const { thumbnail } = await screenSource(display, { width, height })
  if (thumbnail.isEmpty()) throw new Error('The screen could not be captured.')
  const size = thumbnail.getSize()
  return { bounds: display.bounds, scale: size.width / display.bounds.width, ...size, bgra: thumbnail.toBitmap() }
}
