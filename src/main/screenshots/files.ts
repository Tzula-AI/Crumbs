import { open, readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { kindOfScreenshotName, type ScreenshotKind } from '@shared/screenshot-names'
import type { Run } from '../updates/install'

export interface Screenshot {
  path: string
  name: string
  kind: ScreenshotKind
  key: string
  version: string
  bytes: number
  takenAt: number
}

type IsMarked = (path: string) => Promise<boolean>

const mark = 'com.apple.metadata:kMDItemIsScreenCapture'
const markedTrue = /^62706c697374303009/i
const pictures = new Set(['.png', '.jpg', '.jpeg', '.heic', '.tif', '.tiff', '.gif', '.bmp', '.webp', '.pdf'])
const recordings = new Set(['.mov', '.mp4', '.webm'])
const filesAtOnce = 8
const pngEnd = 'IEND'

export function markReader(platform: NodeJS.Platform, run: Run): IsMarked {
  if (platform !== 'darwin') return async () => false
  return async (path) => markedTrue.test((await run('/usr/bin/xattr', ['-px', mark, path]).catch(() => '')).replace(/\s/g, ''))
}

export class ScreenshotFinder {
  private known = new Map<string, boolean>()

  constructor(private readonly isMarked: IsMarked) {}

  async find(folder: string): Promise<Screenshot[]> {
    const entries = await readdir(folder, { withFileTypes: true })
    const names = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.') && kindOf(entry.name)).map(({ name }) => name)
    const known = new Map<string, boolean>()
    const found: Screenshot[] = []
    for (let from = 0; from < names.length; from += filesAtOnce) {
      const some = await Promise.all(names.slice(from, from + filesAtOnce).map((name) => this.recognise(folder, name, known)))
      found.push(...some.filter((file) => file !== null))
    }
    this.known = known
    return found.sort((one, other) => one.takenAt - other.takenAt)
  }

  private async recognise(folder: string, name: string, known: Map<string, boolean>): Promise<Screenshot | null> {
    const path = join(folder, name)
    const file = await stat(path).catch(() => null)
    if (!file) return null
    const version = `${name}:${file.size}:${file.ctimeMs}`
    const isScreenshot = this.known.get(version) ?? (kindOfScreenshotName(name) !== null || (await this.isMarked(path)))
    known.set(version, isScreenshot)
    if (!isScreenshot) return null
    const madeAt = file.birthtimeMs > 0 ? Math.min(file.birthtimeMs, file.mtimeMs) : file.mtimeMs
    return { path, name, kind: kindOf(name)!, key: `${file.dev}:${file.ino}:${Math.round(file.birthtimeMs || file.mtimeMs)}`, version, bytes: file.size, takenAt: Math.round(madeAt) }
  }
}

function kindOf(name: string): ScreenshotKind | null {
  const ending = extname(name).toLowerCase()
  if (pictures.has(ending)) return 'picture'
  return recordings.has(ending) ? 'recording' : null
}

export async function isWhole({ path, bytes }: Screenshot): Promise<boolean | 'unknown'> {
  const ending = extname(path).toLowerCase()
  if (!bytes) return false
  if (!['.png', '.mov', '.mp4'].includes(ending)) return 'unknown'
  const file = await open(path, 'r')
  try {
    const read = async (at: number, length: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at)
      return buffer.subarray(0, bytesRead)
    }
    if (ending === '.png') return (await read(Math.max(0, bytes - 12), 12)).toString('latin1').includes(pngEnd)
    let hasIndex = false
    let at = 0
    while (at < bytes) {
      const head = await read(at, 16)
      if (head.length < 8) return false
      const short = head.readUInt32BE(0)
      const length = short === 1 && head.length === 16 ? Number(head.readBigUInt64BE(8)) : short || bytes - at
      if (length < 8) return false
      hasIndex ||= head.toString('latin1', 4, 8) === 'moov'
      at += length
    }
    return hasIndex && at === bytes
  } finally {
    await file.close()
  }
}

export function windowTitleIn(png: Uint8Array): string {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const latin = new TextDecoder('latin1')
  if (latin.decode(png.subarray(1, 4)) !== 'PNG') return ''
  for (let at = 8; at + 12 <= png.length; at += 12 + view.getUint32(at)) {
    const kind = latin.decode(png.subarray(at + 4, at + 8))
    if (kind === 'IDAT') return ''
    if (kind !== 'tEXt' && kind !== 'iTXt') continue
    const data = png.subarray(at + 8, at + 8 + view.getUint32(at))
    if (latin.decode(data.subarray(0, 6)) !== 'Title\0') continue
    if (kind === 'tEXt') return latin.decode(data.subarray(6)).trim()
    const isPacked = data[6] === 1
    const afterLanguage = data.indexOf(0, 8) + 1
    const text = data.subarray(data.indexOf(0, afterLanguage) + 1)
    return isPacked ? '' : new TextDecoder().decode(text).trim()
  }
  return ''
}
