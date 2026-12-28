import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ModelFile } from './manifest'

export interface DownloadOptions {
  dir: string
  files: readonly ModelFile[]
  fetcher: typeof fetch
  stopped: AbortSignal
  received(bytes: number): void
  retryAfterMs?: readonly number[]
  silenceLimitMs?: number
}

export class Unfixable extends Error {}

const unreachable = 'The download stopped. Check your connection and try again.'
const damaged = 'The download was damaged. Try again.'

export async function downloadAll(options: DownloadOptions): Promise<void> {
  const { dir, files, received, stopped } = options
  await mkdir(dir, { recursive: true })
  let finished = 0
  for (const file of files) {
    stopped.throwIfAborted()
    if ((await sizeOf(join(dir, file.name))) !== file.bytes) await downloadPatiently(file, options, finished)
    finished += file.bytes
    received(finished)
  }
}

async function downloadPatiently(file: ModelFile, options: DownloadOptions, before: number): Promise<void> {
  const { dir, stopped, retryAfterMs = [1_000, 4_000, 15_000] } = options
  const part = join(dir, `${file.name}.part`)
  let failures = 0
  for (;;) {
    const sizeBefore = await sizeOf(part)
    try {
      await continueDownload(file, part, options, before)
      if ((await sha256Of(part)) !== file.sha256) {
        await rm(part, { force: true })
        throw new Unfixable(damaged)
      }
      await rename(part, join(dir, file.name))
      return
    } catch (error) {
      stopped.throwIfAborted()
      if (error instanceof Unfixable) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new Error('There is not enough space on this computer.')
      if ((await sizeOf(part)) > sizeBefore) failures = 0
      if (failures === retryAfterMs.length) throw new Error(unreachable)
      await pause(retryAfterMs[failures++], stopped)
    }
  }
}

async function continueDownload(
  file: ModelFile,
  part: string,
  { fetcher, stopped, received, silenceLimitMs = 30_000 }: DownloadOptions,
  before: number
): Promise<void> {
  let size = await sizeOf(part)
  if (size > file.bytes) {
    await rm(part, { force: true })
    size = 0
  }
  if (size === file.bytes) return

  const silence = new AbortController()
  let timer = setTimeout(() => silence.abort(), silenceLimitMs)
  try {
    const reply = await fetcher(file.url, {
      headers: { range: `bytes=${size}-`, 'user-agent': 'crumbs/0.1' },
      signal: AbortSignal.any([stopped, silence.signal])
    })
    const continues = reply.status === 206 && reply.headers.get('content-range')?.startsWith(`bytes ${size}-`)
    if (!reply.body || !(continues || reply.status === 200)) throw new Error(`The host answered with ${reply.status}`)
    if (reply.url && !reply.url.startsWith('https://')) throw new Unfixable(unreachable)
    if (!continues) size = 0

    const target = await open(part, continues ? 'a' : 'w')
    try {
      for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer)
        timer = setTimeout(() => silence.abort(), silenceLimitMs)
        size += chunk.byteLength
        if (size > file.bytes) throw new Unfixable(damaged)
        await target.writeFile(chunk)
        received(before + size)
      }
      await target.datasync()
    } finally {
      await target.close()
    }
    if (size < file.bytes) throw new Error('The connection was closed early')
  } finally {
    clearTimeout(timer)
  }
}

async function sizeOf(path: string): Promise<number> {
  return stat(path).then(
    ({ size }) => size,
    () => 0
  )
}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

async function pause(ms: number, stopped: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  stopped.addEventListener('abort', () => resolve(), { once: true })
  await promise
  clearTimeout(timer)
  stopped.throwIfAborted()
}
