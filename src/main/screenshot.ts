import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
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

export async function shootScreenUnderPointer(): Promise<NativeImage> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const thumbnailSize = {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor)
  }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
  if (!['granted', 'not-needed'].includes(screenPermission())) throw new Error('No permission')
  const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('No screenshot')
  return source.thumbnail
}

export async function shootChosenArea(): Promise<NativeImage | 'cancelled'> {
  const file = join(tmpdir(), `magpie-${randomUUID()}.png`)
  const [tool, args] = process.platform === 'darwin'
    ? ['/usr/sbin/screencapture', ['-i', '-x', '-o', file]] as const
    : ['spectacle', ['-r', '-b', '-n', '-o', file]] as const
  await new Promise<void>((done) => execFile(tool, [...args], () => done()))
  try {
    const picture = nativeImage.createFromBuffer(await readFile(file))
    return picture.isEmpty() ? 'cancelled' : picture
  } catch {
    return 'cancelled'
  } finally {
    await rm(file, { force: true })
  }
}
