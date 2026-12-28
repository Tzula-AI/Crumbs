import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { downloadAll, type DownloadOptions } from '../../src/main/local/download'
import { modelFiles } from '../../src/main/local/manifest'

const content = Buffer.from(Array.from({ length: 1000 }, (_, at) => at % 251))
const file = {
  name: 'model.onnx',
  url: 'https://models.example/model.onnx',
  bytes: content.length,
  sha256: createHash('sha256').update(content).digest('hex')
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crumbs-models-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const rangeOf = (init?: RequestInit) => Number(/bytes=(\d+)-/.exec(new Headers(init?.headers).get('range') ?? '')?.[1])
const partial = (from: number, to = content.length) =>
  new Response(content.subarray(from, to), { status: 206, headers: { 'content-range': `bytes ${from}-${to - 1}/${content.length}` } })

function cutAfter(from: number, to: number): Response {
  const body = new ReadableStream({
    pull(controller) {
      if (from < to) controller.enqueue(new Uint8Array(content.subarray(from, (from += 100))))
      else controller.error(new TypeError('cut'))
    }
  })
  return new Response(body, { status: 206, headers: { 'content-range': `bytes ${from}-999/1000` } })
}

function download(fetcher: typeof fetch, changes: Partial<DownloadOptions> = {}): Promise<void> {
  return downloadAll({
    dir, files: [file], fetcher, stopped: new AbortController().signal, received: () => undefined, retryAfterMs: [1, 1], ...changes
  })
}

test('a download that is cut goes on where it stopped', async () => {
  const asked: number[] = []
  const received: number[] = []
  await download(
    async (_url, init) => {
      const from = rangeOf(init)
      asked.push(from)
      return asked.length < 4 ? cutAfter(from, from + 200) : partial(from)
    },
    { received: (bytes) => received.push(bytes) }
  )
  expect(asked).toEqual([0, 200, 400, 600])
  expect(readFileSync(join(dir, file.name))).toEqual(content)
  expect(readdirSync(dir)).toEqual([file.name])
  expect(received.at(-1)).toBe(1000)
  expect(received).toEqual(received.toSorted((one, other) => one - other))
})

test('a part from an earlier run is used, and a finished file is not asked for again', async () => {
  writeFileSync(join(dir, `${file.name}.part`), content.subarray(0, 700))
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => partial(rangeOf(init)))
  await download(fetcher)
  expect(rangeOf(fetcher.mock.calls[0][1])).toBe(700)
  await download(fetcher)
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('a host that ignores the range starts the file over instead of joining two halves', async () => {
  writeFileSync(join(dir, `${file.name}.part`), content.subarray(0, 700))
  await download(async () => new Response(content))
  expect(readFileSync(join(dir, file.name))).toEqual(content)
})

test.each([
  ['changed', () => new Response(Buffer.alloc(content.length, 1))],
  ['too long', () => new Response(Buffer.alloc(content.length + 1))]
])('a %s file is refused and never put in place', async (_name, reply) => {
  await expect(download(async () => reply())).rejects.toThrow('The download was damaged. Try again.')
  expect(existsSync(join(dir, file.name))).toBe(false)
})

test('a host that stays away or stays silent ends in a plain message', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }))
  await expect(download(fetcher)).rejects.toThrow('Check your connection')
  expect(fetcher).toHaveBeenCalledTimes(3)

  const silent: typeof fetch = (_url, init) => {
    const { promise, reject } = Promise.withResolvers<Response>()
    init!.signal!.addEventListener('abort', () => reject(new TypeError('aborted')))
    return promise
  }
  await expect(download(silent, { silenceLimitMs: 1 })).rejects.toThrow('Check your connection')
})

test('stopping keeps the part for later', async () => {
  const stopping = new AbortController()
  const reason = new Error('turned off')
  await expect(
    download(async (_url, init) => cutAfter(rangeOf(init), 300), {
      stopped: stopping.signal,
      received: (bytes) => bytes === 300 && stopping.abort(reason)
    })
  ).rejects.toThrow(reason)
  expect(readdirSync(dir)).toEqual([`${file.name}.part`])
})

test('every model comes from one pinned revision over https', () => {
  for (const { url, sha256, bytes } of modelFiles) {
    expect(url).toMatch(/^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//)
    expect(sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(bytes).toBeGreaterThan(0)
  }
  expect(new Set(modelFiles.map(({ name }) => name)).size).toBe(modelFiles.length)
})
