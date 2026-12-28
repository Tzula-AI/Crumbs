import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { HexColor } from '@shared/types'
import { dominantColors } from './colors'
import type { EngineOptions } from './contract'
import { isSvg } from './filetypes'
import type { ItemRow } from './library'

export const mimeByExt = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as const
export type MediaExt = keyof typeof mimeByExt

export interface Picture {
  bytes: Uint8Array
  thumbJpeg: Uint8Array | null
  ext: MediaExt
  width: number
  height: number
  palette: HexColor[]
}

export interface StoredPicture {
  key: string
  ext: MediaExt
}

export interface StoredFiles {
  id: string
  pictures: StoredPicture[]
  originalExt: string
}

const tooLargeMessage = 'This picture is too large.'
const maxPreviewedBytes = 30 * 1024 * 1024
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
  return { ...(await decode(bytes, decodeImage)), bytes, ext }
}

export async function previewOfFile(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']): Promise<Picture | null> {
  if (bytes.byteLength > maxPreviewedBytes || !(sniffPicture(bytes) || isSvg(bytes))) return null
  const decoded = await decode(bytes, decodeImage).catch(() => null)
  return decoded && { ...decoded, bytes: decoded.thumbJpeg, ext: 'jpg' }
}

async function decode(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']) {
  const decoded = await decodeImage(bytes).catch((error: unknown) => {
    if (error instanceof Error && error.message === tooLargeMessage) throw error
    return null
  })
  if (!decoded?.width || !decoded.height) throw new Error('This picture could not be read.')
  const { thumbJpeg, width, height, sampleRgba } = decoded
  return { thumbJpeg, width, height, palette: dominantColors(sampleRgba) }
}

export class MediaStore {
  private readonly mediaDir: string
  private readonly thumbDir: string

  constructor(dir: string) {
    this.mediaDir = join(dir, 'media')
    this.thumbDir = join(dir, 'thumbs')
    for (const folder of [this.mediaDir, this.thumbDir]) mkdirSync(folder, { recursive: true })
  }

  removeStrays(stored: readonly StoredFiles[], libraryStartedAt: number): void {
    const used = new Set(stored.flatMap((files) => this.pathsOf(files)))
    for (const folder of [this.mediaDir, this.thumbDir]) {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (used.has(path)) continue
        const isUnusedFile = isItemId(name.split('.')[0]) && statSync(path).mtimeMs >= libraryStartedAt
        if (name.endsWith(tempSuffix) || isUnusedFile) rmSync(path, { force: true })
      }
    }
  }

  picturePath(id: string, { key, ext }: StoredPicture): string {
    return join(this.mediaDir, `${fileName(id, key)}.${ext}`)
  }

  thumbFile({ id, type }: Pick<ItemRow, 'id' | 'type'>, picture: StoredPicture): { path: string; mime: string } {
    return type === 'colour' && !picture.key
      ? { path: this.picturePath(id, picture), mime: mimeByExt[picture.ext] }
      : { path: this.thumbPath(id, picture), mime: mimeByExt.jpg }
  }

  thumbPath(id: string, { key }: Pick<StoredPicture, 'key'>): string {
    return join(this.thumbDir, `${fileName(id, key)}.jpg`)
  }

  originalPath(id: string, ext: string): string {
    return join(this.mediaDir, `${fileName(id, 'original')}.${ext}`)
  }

  async writePicture(id: string, key: string, picture: Picture): Promise<void> {
    const stored = { key, ext: picture.ext }
    await this.writeAll({ id, pictures: [stored], originalExt: '' }, [
      [this.picturePath(id, stored), picture.bytes],
      ...(picture.thumbJpeg ? [[this.thumbPath(id, stored), picture.thumbJpeg] as const] : [])
    ])
  }

  async writeOriginal(id: string, ext: string, bytes: Uint8Array): Promise<void> {
    await this.writeAll({ id, pictures: [], originalExt: ext }, [[this.originalPath(id, ext), bytes]])
  }

  async remove(files: StoredFiles): Promise<void> {
    await Promise.all(this.pathsOf(files).map((path) => rm(path, { force: true })))
  }

  private async writeAll(files: StoredFiles, contents: (readonly [path: string, bytes: Uint8Array])[]): Promise<void> {
    const writes = await Promise.allSettled(contents.map(([path, bytes]) => writeAtomically(path, bytes)))
    const failed = writes.find((write) => write.status === 'rejected')
    if (!failed) return
    await this.remove(files)
    throw failed.reason
  }

  private pathsOf({ id, pictures, originalExt }: StoredFiles): string[] {
    return [
      ...pictures.flatMap((picture) => [this.picturePath(id, picture), this.thumbPath(id, picture)]),
      ...(originalExt ? [this.originalPath(id, originalExt)] : [])
    ]
  }
}

function fileName(id: string, key: string): string {
  if (!isItemId(id)) throw new Error('This item no longer exists.')
  return key ? `${id}.${key}` : id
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
