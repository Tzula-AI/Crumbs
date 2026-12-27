import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { HexColor } from '@shared/types'
import { dominantColors } from './colors'
import type { EngineOptions } from './contract'

export const mimeByExt = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as const
export type MediaExt = keyof typeof mimeByExt

export interface Picture {
  bytes: Uint8Array
  thumbJpeg: Uint8Array
  ext: MediaExt
  width: number
  height: number
  palette: HexColor[]
}

export interface StoredPicture {
  id: string
  ext: MediaExt
}

const tooLargeMessage = 'This picture is too large.'
const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const tempSuffix = '.partial'

export function isItemId(id: unknown): id is string {
  return typeof id === 'string' && uuidPattern.test(id)
}

export function sniffPicture(bytes: Uint8Array): MediaExt | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (bytes[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  return null
}

export async function readPicture(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']): Promise<Picture> {
  const ext = sniffPicture(bytes)
  if (!ext) throw new Error('Only PNG, JPEG, GIF and WebP pictures can be saved.')
  const decoded = await decodeImage(bytes).catch((error: unknown) => {
    if (error instanceof Error && error.message === tooLargeMessage) throw error
    return null
  })
  if (!decoded?.width || !decoded.height) throw new Error('This picture could not be read.')
  return {
    bytes,
    ext,
    thumbJpeg: decoded.thumbJpeg,
    width: decoded.width,
    height: decoded.height,
    palette: dominantColors(decoded.sampleRgba)
  }
}

export class MediaStore {
  private readonly mediaDir: string
  private readonly thumbDir: string

  constructor(dir: string) {
    this.mediaDir = join(dir, 'media')
    this.thumbDir = join(dir, 'thumbs')
    for (const folder of [this.mediaDir, this.thumbDir]) mkdirSync(folder, { recursive: true })
  }

  removeStrays(stored: readonly StoredPicture[], libraryStartedAt: number): void {
    const used = new Set(stored.flatMap(({ id, ext }) => [this.path('item', id, ext), this.path('thumb', id, ext)]))
    for (const folder of [this.mediaDir, this.thumbDir]) {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        const isUnusedPicture = isItemId(name.split('.')[0]) && !used.has(path)
        const isStray = name.endsWith(tempSuffix) || (isUnusedPicture && statSync(path).mtimeMs >= libraryStartedAt)
        if (isStray) rmSync(path, { force: true })
      }
    }
  }

  path(kind: 'item' | 'thumb', id: string, ext: string): string {
    if (!isItemId(id)) throw new Error('This item no longer exists.')
    return kind === 'item' ? join(this.mediaDir, `${id}.${ext}`) : join(this.thumbDir, `${id}.jpg`)
  }

  async write(id: string, picture: Picture): Promise<void> {
    const writes = await Promise.allSettled([
      writeAtomically(this.path('item', id, picture.ext), picture.bytes),
      writeAtomically(this.path('thumb', id, picture.ext), picture.thumbJpeg)
    ])
    const failed = writes.find((write) => write.status === 'rejected')
    if (!failed) return
    await this.remove(id, picture.ext)
    throw failed.reason
  }

  async remove(id: string, ext: string): Promise<void> {
    await Promise.all([
      rm(this.path('item', id, ext), { force: true }),
      rm(this.path('thumb', id, ext), { force: true })
    ])
  }
}

async function writeAtomically(path: string, bytes: Uint8Array): Promise<void> {
  const temp = `${path}.${randomUUID()}${tempSuffix}`
  try {
    const file = await open(temp, 'wx')
    try {
      await file.writeFile(bytes)
      await file.datasync()
    } finally {
      await file.close()
    }
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}
