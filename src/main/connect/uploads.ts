import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CHUNK_BYTES, LARGEST_FILE_BYTES } from '@shared/bridge'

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

  async add({ file, data }: { file: string; data: string }): Promise<void> {
    const size = this.sizes.get(file)
    if (size === undefined || typeof data !== 'string') throw new Error('This file is no longer being saved.')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length > CHUNK_BYTES) throw new Error('This piece is too large.')
    if (size + bytes.length > LARGEST_FILE_BYTES) {
      await this.drop(file)
      throw new Error('This file is larger than 500 MB, so it was not saved.')
    }
    this.sizes.set(file, size + bytes.length)
    await appendFile(this.path(file), bytes)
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
