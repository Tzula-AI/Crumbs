import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { HexColor } from '@shared/types'
import { dominantColors } from './colors'
import type { EngineOptions } from './contract'
import { isSvg } from './filetypes'

export const mimeByExt = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as const
export type MediaExt = keyof typeof mimeByExt

export interface Picture {
  bytes: Uint8Array
  thumb: Uint8Array | null
  thumbExt: MediaExt | ''
  ext: MediaExt
  width: number
  height: number
  palette: HexColor[]
}

export interface StoredPicture {
  key: string
  ext: MediaExt
  thumbExt: MediaExt | ''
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

export function isMoving(bytes: Uint8Array): boolean {
  const ext = sniffPicture(bytes)
  const chunk = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (ext === 'webp') return chunk(12) === 'VP8X' && (bytes[20] & 2) !== 0
  if (ext !== 'png') return ext === 'gif'
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 8; at + 8 <= bytes.length && chunk(at + 4) !== 'IDAT'; at += 12 + view.getUint32(at)) {
    if (chunk(at + 4) === 'acTL') return true
  }
  return false
}

export async function readPicture(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']): Promise<Picture> {
  const ext = sniffPicture(bytes)
  if (!ext) throw new Error('Only PNG, JPEG, GIF and WebP pictures can be saved.')
  return { ...(await decode(bytes, decodeImage)), bytes, ext }
}

export async function previewOfFile(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']): Promise<Picture | null> {
  if (bytes.byteLength > maxPreviewedBytes || !(sniffPicture(bytes) || isSvg(bytes))) return null
  const decoded = await decode(bytes, decodeImage).catch(() => null)
  return decoded && { ...decoded, bytes: decoded.thumb, ext: decoded.thumbExt }
}

async function decode(bytes: Uint8Array, decodeImage: EngineOptions['decodeImage']) {
  const decoded = await decodeImage(bytes).catch((error: unknown) => {
    if (error instanceof Error && error.message === tooLargeMessage) throw error
    return null
  })
  if (!decoded?.width || !decoded.height) throw new Error('This picture could not be read.')
  const { thumb, width, height, sampleRgba } = decoded
  return { thumb, thumbExt: sniffPicture(thumb) ?? ('jpg' as const), width, height, palette: dominantColors(sampleRgba) }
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

  picturePath(id: string, { key, ext }: Pick<StoredPicture, 'key' | 'ext'>): string {
    return join(this.mediaDir, `${fileName(id, key)}.${ext}`)
  }

  thumbFile(id: string, picture: StoredPicture): { path: string; mime: string } {
    return picture.thumbExt
      ? { path: join(this.thumbDir, `${fileName(id, picture.key)}.${picture.thumbExt}`), mime: mimeByExt[picture.thumbExt] }
      : { path: this.picturePath(id, picture), mime: mimeByExt[picture.ext] }
  }

  originalPath(id: string, ext: string): string {
    return join(this.mediaDir, `${fileName(id, 'original')}.${ext}`)
  }

  async writePicture(id: string, key: string, picture: Picture): Promise<void> {
    const stored = { key, ext: picture.ext, thumbExt: picture.thumbExt }
    await this.writeAll({ id, pictures: [stored], originalExt: '' }, [
      [this.picturePath(id, stored), picture.bytes],
      ...(picture.thumb ? [[this.thumbFile(id, stored).path, picture.thumb] as const] : [])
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
      ...pictures.flatMap((picture) => [this.picturePath(id, picture), this.thumbFile(id, picture).path]),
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
