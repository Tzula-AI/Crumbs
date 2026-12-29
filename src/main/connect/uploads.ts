import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { open, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CHUNK_BYTES, LARGEST_FILE_BYTES, TOO_LARGE } from '@shared/bridge'

const MOST_FILES = 8

export function emptyIncoming(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export class Uploads {
  private readonly sizes = new Map<string, number>()

  constructor(private readonly dir: string) {}

  async start(): Promise<string> {
    if (this.sizes.size >= MOST_FILES) throw new Error('Too much is being saved at once.')
    const file = randomUUID()
    this.sizes.set(file, 0)
    await writeFile(this.path(file), '', { mode: 0o600, flag: 'wx' })
    return file
  }

  async add({ file, data, at }: { file: string; data: string; at?: number }): Promise<void> {
    const size = this.sizes.get(file)
    if (size === undefined || typeof data !== 'string') throw new Error('This file is no longer being saved.')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length > CHUNK_BYTES) throw new Error('This piece is too large.')
    const from = at ?? size
    if (!Number.isSafeInteger(from) || from < 0 || from > size) throw new Error('This piece is out of place.')
    if (from + bytes.length > LARGEST_FILE_BYTES) {
      await this.drop(file)
      throw new Error(TOO_LARGE)
    }
    this.sizes.set(file, Math.max(size, from + bytes.length))
    const opened = await open(this.path(file), 'r+')
    try {
      await opened.write(bytes, 0, bytes.length, from)
    } finally {
      await opened.close()
    }
  }

  async take(file: string): Promise<Uint8Array> {
    if (!this.sizes.has(file)) throw new Error('This file is no longer being saved.')
    try {
      return new Uint8Array(await readFile(this.path(file)))
    } finally {
      await this.drop(file)
    }
  }

  async drop(file: string): Promise<void> {
    if (this.sizes.delete(file)) await rm(this.path(file), { force: true })
  }

  async dropAll(): Promise<void> {
    await Promise.all([...this.sizes.keys()].map((file) => this.drop(file)))
  }

  private path(file: string): string {
    return join(this.dir, file)
  }
}
