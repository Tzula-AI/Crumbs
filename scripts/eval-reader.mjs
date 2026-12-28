import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { chromium } from 'playwright'
import { testBrowser } from '../test/extension/browser.mjs'

const root = join(import.meta.dirname, '..')
const pageScript = join(root, 'out/main/reader-page.js')
const runtime = join(root, 'resources/onnxruntime')
const types = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json' }
const headers = {
  'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff'
}

export async function sha256Of(path) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

export async function checkModels(dir, files) {
  for (const { name, bytes, sha256 } of files) {
    const path = join(dir, name)
    if ((await stat(path)).size !== bytes || (await sha256Of(path)) !== sha256) throw new Error(`${name} is not the pinned file.`)
  }
}

export async function openReaders(models, count) {
  const pictures = new Map()
  let nextPicture = 0
  const server = createServer((request, response) => {
    void serve(new URL(request.url, 'http://localhost').pathname, response).catch(() => response.destroy())
  })
  const serve = async (path, response) => {
    if (path === '/') {
      response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' })
      return response.end('<!doctype html><meta charset="utf-8"><script type="module" src="/reader-page.js"></script>')
    }
    const [, folder, name = ''] = /^\/(?:([\w-]+)\/)?([\w.-]*)$/.exec(path) ?? []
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
    return {
      lookAt: about('lookAt'),
      lookAtParts: about('lookAtParts'),
      readWords: about('readWords'),
      embedText: (words) => page.evaluate((text) => globalThis.reader.embedText(text), words),
      isolated: () => page.evaluate(() => globalThis.crossOriginIsolated)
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
