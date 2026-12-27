import { execFile, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopCapturer, nativeImage, screen, systemPreferences, type NativeImage } from 'electron'
import type { PermissionState } from '@shared/types'

export function screenPermission(): PermissionState {
  if (process.platform !== 'darwin') return 'not-needed'
  const status = systemPreferences.getMediaAccessStatus('screen')
  if (status === 'granted') return 'granted'
  return status === 'denied' || status === 'restricted' ? 'denied' : 'unknown'
}

export const mayCaptureScreen = () => ['granted', 'not-needed'].includes(screenPermission())

const askForPermission = () => desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })

export async function shootScreenUnderPointer(): Promise<NativeImage> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const thumbnailSize = {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor)
  }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
  if (!mayCaptureScreen()) throw new Error('No permission')
  const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('No screenshot')
  return source.thumbnail
}

const AREA_FILE = /^magpie-area-[\w-]+\.png$/
let choosing: ChildProcess | null = null

export async function discardAreaShots(): Promise<void> {
  choosing?.kill()
  const left = (await readdir(tmpdir())).filter((name) => AREA_FILE.test(name))
  await Promise.all(left.map((name) => rm(join(tmpdir(), name), { force: true })))
}

export async function shootChosenArea(): Promise<NativeImage | 'cancelled'> {
  if (!mayCaptureScreen()) {
    await askForPermission()
    throw new Error('No permission')
  }
  const file = join(tmpdir(), `magpie-area-${randomUUID()}.png`)
  const [tool, args] = process.platform === 'darwin'
    ? ['/usr/sbin/screencapture', ['-i', '-x', '-o', file]] as const
    : ['spectacle', ['-r', '-b', '-n', '-o', file]] as const
  await new Promise<void>((done) => (choosing = execFile(tool, [...args], () => done())))
  choosing = null
  try {
    const picture = nativeImage.createFromBuffer(await readFile(file))
    return picture.isEmpty() ? 'cancelled' : picture
  } catch {
    return 'cancelled'
  } finally {
    await rm(file, { force: true })
  }
}
