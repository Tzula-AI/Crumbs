import { open as openFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { testBrowser } from '../test/extension/browser.mjs'

const root = join(import.meta.dirname, '..')
const pageScript = join(root, 'out/main/reader-page.js')
const runtime = join(root, 'resources/onnxruntime')
const types = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json' }
const headers = {
  'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; media-src 'self'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff'
}

async function partOf(path, range = 'bytes=0-') {
  const file = await openFile(path)
  try {
    const { size } = await file.stat()
    const [from, to] = range.slice('bytes='.length).split('-')
    const start = Number(from)
    const end = Math.min(size - 1, Number(to || size - 1))
    const { buffer } = await file.read(Buffer.alloc(end - start + 1), 0, end - start + 1, start)
    return { body: buffer, headers: { 'content-range': `bytes ${start}-${end}/${size}` } }
  } finally {
    await file.close()
  }
}

export async function openReaders(models, count) {
  const pictures = new Map()
  const sounds = new Map()
  let nextPicture = 0
  const server = createServer((request, response) => {
    void serve(new URL(request.url, 'http://localhost').pathname, response, request.headers.range).catch(() => response.destroy())
  })
  const serve = async (path, response, range) => {
    if (path === '/') {
      response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' })
      return response.end('<!doctype html><meta charset="utf-8"><script type="module" src="/reader-page.js"></script>')
    }
    const [, folder, name = ''] = /^\/(?:([\w-]+)\/)?([\w.-]*)$/.exec(path) ?? []
    if (folder === 'sound' && sounds.has(name)) {
      const part = await partOf(sounds.get(name), range)
      response.writeHead(206, { ...headers, ...part.headers })
      return response.end(part.body)
    }
    const body =
      folder === 'picture' ? pictures.get(name)
      : path === '/reader-page.js' ? await readFile(pageScript)
      : folder === 'runtime' || folder === 'models' ? await readFile(join(folder === 'runtime' ? runtime : models, name)).catch(() => null)
      : null
    response.writeHead(body ? 200 : 404, { ...headers, 'content-type': types[name.split('.').at(-1)] ?? 'application/octet-stream' })
    response.end(body ?? undefined)
  }
  const { promise: listening, resolve } = Promise.withResolvers()
  server.listen(0, '127.0.0.1', resolve)
  await listening

  const browser = await chromium.launch({ executablePath: testBrowser })
  const open = async () => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction(() => 'reader' in globalThis)
    const about = (question) => async (bytes) => {
      const id = String(nextPicture++)
      pictures.set(id, bytes)
      try {
        return await page.evaluate(([name, address]) => globalThis.reader[name](address), [question, `/picture/${id}`])
      } finally {
        pictures.delete(id)
      }
    }
    const withSound = async (path, use) => {
      const id = String(nextPicture++)
      sounds.set(id, path)
      try {
        return await use(`/sound/${id}`)
      } finally {
        sounds.delete(id)
      }
    }
    return {
      lookAt: about('lookAt'),
      lookAtParts: about('lookAtParts'),
      readWords: about('readWords'),
      hear: (path, ...times) => withSound(path, (address) => page.evaluate(([given, ...rest]) => globalThis.reader.hear(given, ...rest), [address, ...times])),
      durationOf: (path) => withSound(path, (address) => page.evaluate((given) => globalThis.reader.durationOf(given), address)),
      embedSound: (words) => page.evaluate((text) => globalThis.reader.embedSound(text), words),
      embedText: (words) => page.evaluate((text) => globalThis.reader.embedText(text), words),
      embedSearch: (words) => page.evaluate((text) => globalThis.reader.embedSearch(text), words),
      embedPassages: (passages) => page.evaluate((texts) => globalThis.reader.embedPassages(texts), passages)
    }
  }
  const readers = await Promise.all(Array.from({ length: count }, open))
  return {
    readers,
    async close() {
      await browser.close()
      server.close()
    }
  }
}
