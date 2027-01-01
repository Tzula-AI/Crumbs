import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { extname, join, parse } from 'node:path'
import type { Item } from '@shared/types'

const DAY_MS = 24 * 60 * 60 * 1000
const LONGEST_NAME = 120
const MOST_TRIES = 3
const OPENS_SAFELY = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'heic', 'ico', 'psd', 'ai', 'fig', 'sketch', 'xd',
  'mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'mid', 'midi',
  'pdf', 'epub', 'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'rtf', 'srt', 'vtt',
  'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
  'zip', 'tar', 'gz', '7z', 'rar', 'ttf', 'otf', 'woff', 'woff2', 'glb', 'gltf', 'obj', 'stl'
])

export const opensSafely = (path: string) => OPENS_SAFELY.has(extname(path).slice(1).toLowerCase())

export function originalName({ fileName, title }: Pick<Item, 'fileName' | 'title'>, storedPath: string): string {
  const extension = extname(storedPath)
  const wanted = (fileName || title).replace(/[\p{Cc}\p{Cf}/\\:*?"<>|]/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '')
  const hasExtension = extname(wanted).toLowerCase() === extension.toLowerCase()
  const stem = (hasExtension && extension ? wanted.slice(0, -extension.length) : wanted).slice(0, LONGEST_NAME).trim() || 'Crumbs'
  return stem + (hasExtension && extension ? extname(wanted) : extension)
}

export async function copyWithOriginalName(folder: string, item: Item, storedPath: string): Promise<string> {
  const [, version = ''] = parse(storedPath).name.split('.')
  const place = join(folder, item.id, version)
  await mkdir(place, { recursive: true })
  const copy = join(place, originalName(item, storedPath))
  const [stored, existing] = await Promise.all([stat(storedPath), stat(copy).catch(() => null)])
  if (!existing || existing.mtimeMs < stored.mtimeMs) await copyFile(storedPath, copy)
  return copy
}

export async function fromOneRevision<T>(timesMarked: () => number, gather: () => Promise<T>, dropped: (result: T) => Promise<unknown> = async () => undefined): Promise<T> {
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    const before = timesMarked()
    try {
      const result = await gather()
      if (timesMarked() === before) return result
      await dropped(result)
    } catch (error) {
      if (timesMarked() === before) throw error
    }
  }
  throw new Error('This picture is being changed right now. Try again in a moment.')
}

export async function removeCopiesOf(folder: string, id: string): Promise<void> {
  await rm(join(folder, id), { recursive: true, force: true })
}

export async function removeCopiesWithHidden(folder: string, hidesPart: (id: string) => Promise<boolean>): Promise<void> {
  for (const id of await readdir(folder).catch(() => [])) if (await hidesPart(id)) await removeCopiesOf(folder, id)
}

export async function removeOldCopies(folder: string, keptForDays = 7): Promise<void> {
  const oldest = Date.now() - keptForDays * DAY_MS
  for (const name of await readdir(folder).catch(() => [])) {
    const place = join(folder, name)
    const { mtimeMs } = await stat(place).catch(() => ({ mtimeMs: 0 }))
    if (mtimeMs < oldest) await rm(place, { recursive: true, force: true })
  }
}
